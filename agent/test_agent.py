"""Tests for pgaas-agent: python3 -m unittest discover -s agent (no Kubernetes or PGaas needed)."""

import hashlib
import hmac
import io
import json
import time
import unittest
import urllib.error

import agent

TOKEN = "pgaas_test-token"
CREDS = {
    "app": "taskmanager", "env": "dev", "database": "taskmanager-dev-host-request-db",
    "username": "taskmanager-dev-host-request-db", "password": "p@ss/word:1",
    "endpoint": "postgres.infra-dev.svc.cluster.local:5432",
    "jdbcUrl": "jdbc:postgresql://postgres.infra-dev.svc.cluster.local:5432/taskmanager-dev-host-request-db",
}


def signed(body, token=TOKEN, ts=None):
    ts = str(int(ts if ts is not None else time.time()))
    key = hashlib.sha256(token.encode()).digest()
    return ts, "sha256=" + hmac.new(key, ts.encode() + b"." + body, hashlib.sha256).hexdigest()


class FakeKubernetes:
    def __init__(self, fail=False):
        self.written, self.fail = [], fail

    def write_secret(self, name, data, labels):
        if self.fail:
            raise RuntimeError("forbidden")
        self.written.append((name, data, labels))


def make_agent(kube=None):
    settings = agent.Settings.from_env({"PGAAS_APP": "taskmanager", "PGAAS_ENV": "dev", "PGAAS_TOKEN": TOKEN})
    return agent.Agent(settings, kube or FakeKubernetes())


class AgentTests(unittest.TestCase):
    def test_settings_defaults(self):
        s = make_agent().settings
        self.assertEqual(s.secret_name, "taskmanager-db")
        self.assertEqual(s.pgaas_url, "http://pgaas.infra-dev.svc.cluster.local:8090")
        with self.assertRaises(SystemExit):
            agent.Settings.from_env({"PGAAS_APP": "x"})

    def test_signature_and_freshness(self):
        body = json.dumps(CREDS).encode()
        ts, sig = signed(body)
        self.assertTrue(agent.verify(TOKEN, ts, sig, body))
        self.assertFalse(agent.verify("other-token", ts, sig, body))
        self.assertFalse(agent.verify(TOKEN, ts, sig, body + b" "))
        old_ts, old_sig = signed(body, ts=time.time() - 3600)
        self.assertFalse(agent.verify(TOKEN, old_ts, old_sig, body))
        self.assertFalse(agent.verify(TOKEN, None, sig, body))

    def test_secret_keys_for_spring_node_and_libpq(self):
        data = agent.secret_data(CREDS)
        self.assertEqual(data["SPRING_DATASOURCE_URL"], CREDS["jdbcUrl"])
        self.assertEqual(data["SPRING_DATASOURCE_PASSWORD"], "p@ss/word:1")
        # Special characters in the password are escaped in the URL form.
        self.assertEqual(data["DATABASE_URL"], "postgresql://taskmanager-dev-host-request-db:p%40ss%2Fword%3A1"
                                               "@postgres.infra-dev.svc.cluster.local:5432/taskmanager-dev-host-request-db")
        self.assertEqual((data["PGHOST"], data["PGPORT"]), ("postgres.infra-dev.svc.cluster.local", "5432"))

    def test_receive_writes_the_secret_only_for_a_good_delivery(self):
        kube = FakeKubernetes()
        a = make_agent(kube)
        body = json.dumps(CREDS).encode()
        self.assertEqual(a.receive(*signed(body, token="wrong"), body), 401)
        other = json.dumps({**CREDS, "app": "orders"}).encode()
        self.assertEqual(a.receive(*signed(other), other), 400)
        self.assertEqual(kube.written, [])
        self.assertEqual(a.receive(*signed(body), body), 204)
        name, data, labels = kube.written[0]
        self.assertEqual(name, "taskmanager-db")
        self.assertEqual(data["PGDATABASE"], "taskmanager-dev-host-request-db")
        self.assertEqual(labels["app.kubernetes.io/managed-by"], "pgaas-agent")
        self.assertEqual(a.state["database"], "taskmanager-dev-host-request-db")

    def test_secret_write_failure_makes_pgaas_retry(self):
        a = make_agent(FakeKubernetes(fail=True))
        body = json.dumps(CREDS).encode()
        self.assertEqual(a.receive(*signed(body), body), 500)
        self.assertIn("forbidden", a.state["lastError"])

    def test_request_retries_until_accepted(self):
        calls, sleeps = [], []

        class Response(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

        def opener(request, timeout):
            calls.append((request.full_url, request.get_header("Authorization")))
            if len(calls) == 1:
                raise urllib.error.URLError("connection refused")
            if len(calls) == 2:
                raise urllib.error.HTTPError(request.full_url, 403, "Forbidden", {}, io.BytesIO(b"not in registry"))
            return Response(b'{"database":"taskmanager-dev-host-request-db","status":"Ready"}')

        a = make_agent()
        self.assertTrue(a.request_database(attempts=5, sleep=sleeps.append, opener=opener))
        self.assertEqual(calls[0], ("http://pgaas.infra-dev.svc.cluster.local:8090/api/v1/databases/taskmanager/dev",
                                    "Bearer " + TOKEN))
        self.assertEqual(sleeps, [5, 60])  # not in the registry yet: wait longer
        self.assertTrue(a.state["requested"])


if __name__ == "__main__":
    unittest.main()
