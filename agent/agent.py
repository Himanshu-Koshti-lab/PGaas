"""pgaas-agent: gets an app's database from PGaas and keeps its credentials in a Kubernetes Secret.

Runs next to the app (its own small Deployment and Service), with the app's registry token:

1. On start it asks PGaas for the database: POST {PGAAS_URL}/api/v1/databases/{app}/{env},
   retrying until PGaas accepts.
2. PGaas creates <app>-<env>-host-request-db if needed and POSTs the credentials to the url of the
   app's registry entry, which points here: /pgaas/credentials.
3. The agent checks the signature (HMAC-SHA256 keyed with SHA-256 of the token, over
   "<X-PGaas-Timestamp>.<body>") and the timestamp, then writes the Secret SECRET_NAME
   (default <app>-db) in its own namespace. The app reads that Secret as environment variables:
   SPRING_DATASOURCE_URL/_USERNAME/_PASSWORD, DATABASE_URL, and PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD.

Only the Python standard library is used. Settings come from the environment (see Settings).
"""

import hashlib
import hmac
import json
import os
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SA_DIR = "/var/run/secrets/kubernetes.io/serviceaccount"
MAX_SKEW_SECONDS = 300


def log(message):
    print(time.strftime("%Y-%m-%dT%H:%M:%S") + " " + message, flush=True)


@dataclass(frozen=True)
class Settings:
    app: str
    env: str
    token: str
    pgaas_url: str
    secret_name: str
    port: int

    @staticmethod
    def from_env(environ=os.environ):
        missing = [k for k in ("PGAAS_APP", "PGAAS_ENV", "PGAAS_TOKEN") if not environ.get(k)]
        if missing:
            raise SystemExit("pgaas-agent: missing settings: " + ", ".join(missing))
        app = environ["PGAAS_APP"]
        return Settings(
            app=app,
            env=environ["PGAAS_ENV"],
            token=environ["PGAAS_TOKEN"].strip(),
            pgaas_url=environ.get("PGAAS_URL", "http://pgaas.infra-dev.svc.cluster.local:8090").rstrip("/"),
            secret_name=environ.get("SECRET_NAME", app + "-db"),
            port=int(environ.get("PORT", "8080")),
        )


def verify(token, timestamp, signature, body, now=None):
    """True when the body was signed by PGaas with this app's token, within the last few minutes."""
    try:
        sent = int(timestamp)
    except (TypeError, ValueError):
        return False
    if abs((now if now is not None else time.time()) - sent) > MAX_SKEW_SECONDS:
        return False
    key = hashlib.sha256(token.encode()).digest()
    expected = "sha256=" + hmac.new(key, timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature or "")


def secret_data(creds):
    """The Secret's keys, for Spring Boot (SPRING_DATASOURCE_*), Node (DATABASE_URL) and libpq (PG*) apps."""
    host, _, port = creds["endpoint"].rpartition(":")
    user, password, database = creds["username"], creds["password"], creds["database"]
    quote = lambda s: urllib.parse.quote(s, safe="")
    return {
        "SPRING_DATASOURCE_URL": creds["jdbcUrl"],
        "SPRING_DATASOURCE_USERNAME": user,
        "SPRING_DATASOURCE_PASSWORD": password,
        "DATABASE_URL": f"postgresql://{quote(user)}:{quote(password)}@{host}:{port}/{quote(database)}",
        "PGHOST": host,
        "PGPORT": port,
        "PGDATABASE": database,
        "PGUSER": user,
        "PGPASSWORD": password,
    }


class Kubernetes:
    """Writes one Secret in the agent's own namespace, with the pod's service account."""

    def __init__(self, base="https://kubernetes.default.svc", sa_dir=SA_DIR):
        self.base = base
        self.sa_dir = sa_dir

    def _call(self, method, path, body, content_type="application/json"):
        with open(os.path.join(self.sa_dir, "token")) as f:  # re-read: projected tokens rotate
            token = f.read().strip()
        context = ssl.create_default_context(cafile=os.path.join(self.sa_dir, "ca.crt"))
        request = urllib.request.Request(self.base + path, data=json.dumps(body).encode(), method=method,
                                         headers={"Authorization": "Bearer " + token, "Content-Type": content_type})
        with urllib.request.urlopen(request, context=context, timeout=10) as response:
            return response.status

    def write_secret(self, name, data, labels):
        with open(os.path.join(self.sa_dir, "namespace")) as f:
            namespace = f.read().strip()
        path = f"/api/v1/namespaces/{namespace}/secrets"
        try:
            self._call("PATCH", f"{path}/{name}", {"metadata": {"labels": labels}, "stringData": data},
                       "application/merge-patch+json")
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            self._call("POST", path, {"apiVersion": "v1", "kind": "Secret", "type": "Opaque",
                                      "metadata": {"name": name, "labels": labels}, "stringData": data})


class Agent:
    def __init__(self, settings, kubernetes):
        self.settings = settings
        self.kubernetes = kubernetes
        self.state = {"requested": False, "secretWritten": None, "database": None, "lastError": None}

    def receive(self, timestamp, signature, body):
        """Handles a delivery; returns the HTTP status to answer PGaas with (non-2xx makes it retry)."""
        s = self.settings
        if not verify(s.token, timestamp, signature, body):
            log("refused a delivery: bad signature or stale timestamp")
            return 401
        creds = json.loads(body)
        if creds.get("app") != s.app or creds.get("env") != s.env:
            log(f"refused a delivery for {creds.get('app')}/{creds.get('env')}: this agent is for {s.app}/{s.env}")
            return 400
        try:
            labels = {"app.kubernetes.io/managed-by": "pgaas-agent", "pgaas/app": s.app, "pgaas/env": s.env}
            self.kubernetes.write_secret(s.secret_name, secret_data(creds), labels)
        except Exception as e:  # PGaas retries with backoff
            self.state["lastError"] = f"writing secret {s.secret_name}: {e}"
            log(self.state["lastError"])
            return 500
        self.state.update(secretWritten=time.strftime("%Y-%m-%dT%H:%M:%S"), database=creds["database"], lastError=None)
        log(f"wrote secret {s.secret_name} for database {creds['database']}")
        return 204

    def request_database(self, attempts=None, sleep=time.sleep, opener=urllib.request.urlopen):
        """Asks PGaas for the database until it accepts (202). 401/403 are logged and retried slowly."""
        s = self.settings
        url = f"{s.pgaas_url}/api/v1/databases/{urllib.parse.quote(s.app)}/{urllib.parse.quote(s.env)}"
        wait, tries = 5, 0
        while attempts is None or tries < attempts:
            tries += 1
            try:
                request = urllib.request.Request(url, method="POST", data=b"",
                                                 headers={"Authorization": "Bearer " + s.token})
                with opener(request, timeout=10) as response:
                    answer = json.loads(response.read() or b"{}")
                    log(f"PGaas accepted: {answer.get('database')} is {answer.get('status')}, "
                        f"credentials go to {answer.get('sendsTo')}")
                    self.state["requested"] = True
                    return True
            except urllib.error.HTTPError as e:
                detail = e.read().decode(errors="replace")[:300]
                self.state["lastError"] = f"PGaas answered {e.code}: {detail}"
                # 401/403: wrong token or not in the registry yet (a merged PR shows up within minutes).
                wait = 60 if e.code in (401, 403) else wait
            except Exception as e:
                self.state["lastError"] = f"PGaas unreachable: {e}"
            log(self.state["lastError"] + f"; trying again in {wait}s")
            sleep(wait)
            wait = min(wait * 2, 300)
        return False


def handler_for(agent):
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path.rstrip("/") != "/pgaas/credentials":
                return self._send(404)
            length = int(self.headers.get("Content-Length") or 0)
            if length > 65536:
                return self._send(413)
            body = self.rfile.read(length)
            self._send(agent.receive(self.headers.get("X-PGaas-Timestamp"), self.headers.get("X-PGaas-Signature"), body))

        def do_GET(self):
            if self.path == "/healthz":
                return self._send(200, b"ok")
            if self.path == "/status":  # no secrets in here
                return self._send(200, json.dumps({**agent.state, "app": agent.settings.app,
                                                   "env": agent.settings.env,
                                                   "secret": agent.settings.secret_name}).encode())
            self._send(404)

        def _send(self, status, body=b""):
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if body:
                self.wfile.write(body)

        def log_message(self, *args):
            pass

    return Handler


def main():
    settings = Settings.from_env()
    agent = Agent(settings, Kubernetes())
    server = ThreadingHTTPServer(("", settings.port), handler_for(agent))
    log(f"pgaas-agent for {settings.app}/{settings.env} on :{settings.port}, secret {settings.secret_name}")
    threading.Thread(target=agent.request_database, daemon=True).start()
    server.serve_forever()


if __name__ == "__main__":
    sys.exit(main())
