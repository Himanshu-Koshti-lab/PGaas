# Run PGaas in the local kind cluster (see deploy/ and docs/deployment.md).
# ENV picks the environment (default dev): namespace infra-$(ENV), manifests deploy/overlays/$(ENV)/.
#   make cnpg-operator  once per kind cluster: install the CloudNativePG operator that runs Postgres (leader + standby)
#   make deploy         build image → load into kind → secrets → Postgres → databases and roles → PGaas → wait
#   make migrate-to-cnpg once per environment that still runs the old single Postgres: copy it into the new cluster
#   make db-status      which Postgres pod is the leader, which the standby; make failover-test kills the leader
#   make port-forward   open http://localhost:8102
#   make admin-password show the first admin's password (user "admin")
#   make heimdall-secret store PGaas's client secret at Heimdall: turns on "Sign in with Heimdall" (docs/logins.md)
#   make db-port-forward  reach the cluster's Postgres (managed databases) on localhost:15432
#   make agent-image    build pgaas-agent and load it into kind (apps deploy it themselves: agent/README.md)
#   make undeploy       delete PGaas and its Postgres, data included (the shared namespace stays)

KIND_CLUSTER ?= learn
ENV          ?= dev
NS           := infra-$(ENV)
OVERLAY      := deploy/overlays/$(ENV)
# Stop early on an environment without an overlay (make deploy ENV=stage).
ifeq ($(wildcard $(OVERLAY)/kustomization.yaml),)
$(error No overlay for ENV=$(ENV): see deploy/overlays/)
endif
VERSION      := 1.12.0
IMAGE        := pgaas:$(VERSION)
AGENT_IMAGE  := pgaas-agent:$(VERSION)
# Local ports (dev is the only environment).
LOCAL_PORT   ?= 8102
DB_LOCAL_PORT ?= 15432

.PHONY: heimdall-secret image agent-image kind-load cnpg-operator secrets db-ready db-seed metadata-db provisioner-db deploy migrate-to-cnpg \
        db-status failover-test db-port-forward status port-forward admin-password undeploy

CNPG_VERSION := 1.31.0
CNPG_MANIFEST := https://raw.githubusercontent.com/cloudnative-pg/cloudnative-pg/release-$(basename $(CNPG_VERSION))/releases/cnpg-$(CNPG_VERSION).yaml
# psql as the superuser on whichever pod is the leader right now (local socket, no password).
PRIMARY = $$(kubectl -n $(NS) get pod -l cnpg.io/cluster=pgaas-db,cnpg.io/instanceRole=primary -o jsonpath='{.items[*].metadata.name}')
PSQL    = kubectl -n $(NS) exec -i $(PRIMARY) -c postgres -- psql -q -v ON_ERROR_STOP=1 -U postgres

image:
	docker build -t $(IMAGE) .

## The agent apps run next to themselves to receive their database credentials (see agent/README.md).
agent-image:
	docker build -t $(AGENT_IMAGE) agent/
	kind load docker-image $(AGENT_IMAGE) --name $(KIND_CLUSTER)

kind-load: image
	kind load docker-image $(IMAGE) --name $(KIND_CLUSTER)

## The CloudNativePG operator (namespace cnpg-system), shared by every environment. Safe to run again.
cnpg-operator:
	kubectl apply --server-side -f $(CNPG_MANIFEST)
	kubectl -n cnpg-system rollout status deploy/cnpg-controller-manager --timeout=180s

SECRET_KEYS := POSTGRES_PASSWORD PGAAS_DB_PASSWORD PGAAS_METADATA_PASSWORD PGAAS_ADMIN_PASSWORD \
               PGAAS_PROVISIONING_ADMIN_PASSWORD PGAAS_PROVISIONING_TOKEN PGAAS_PROVISIONING_PASSWORD_KEY

## Random passwords, created once. Existing keys are never regenerated (Postgres keeps the first ones);
## keys added by a newer version are filled in. The provisioning key must be 32 random bytes in Base64.
secrets:
	@kubectl apply -f $(OVERLAY)/namespace.yaml >/dev/null
	@kubectl -n $(NS) get secret pgaas-secrets >/dev/null 2>&1 || kubectl -n $(NS) create secret generic pgaas-secrets
	@for key in $(SECRET_KEYS); do \
	  if [ -z "$$(kubectl -n $(NS) get secret pgaas-secrets -o jsonpath="{.data.$$key}")" ]; then \
	    kubectl -n $(NS) patch secret pgaas-secrets --type merge \
	      -p "{\"stringData\":{\"$$key\":\"$$(if [ $$key = PGAAS_PROVISIONING_PASSWORD_KEY ]; then openssl rand -base64 32; else openssl rand -hex 24; fi)\"}}" \
	      >/dev/null && echo "pgaas-secrets: added $$key"; \
	  fi; done
	@# The operator wants the database owner's login as a basic-auth Secret: same password as before.
	@kubectl -n $(NS) create secret generic pgaas-db-owner --type=kubernetes.io/basic-auth \
	  --from-literal=username=pgaas_admin \
	  --from-literal=password="$$(kubectl -n $(NS) get secret pgaas-secrets -o jsonpath='{.data.POSTGRES_PASSWORD}' | base64 -d)" \
	  --dry-run=client -o yaml | kubectl apply -f - >/dev/null

## Wait until the Postgres cluster has a leader and its standby is streaming.
db-ready:
	kubectl -n $(NS) wait cluster/pgaas-db --for=condition=Ready --timeout=600s

## The reader role and the demo data, once: skipped when pgaas_reader exists (also after migrate-to-cnpg).
## Every deploy then sets the reader's password from the Secret and keeps it read-only.
db-seed:
	@if [ -z "$$($(PSQL) -d pgaas -Atc "SELECT 1 FROM pg_roles WHERE rolname = 'pgaas_reader'")" ]; then \
	  echo "Seeding pgaas_reader and the demo databases"; \
	  $(PSQL) -d pgaas < db/init.sql && $(PSQL) -d pgaas < db/demo-databases.sql; \
	fi
	@# CONNECT is explicit: CloudNativePG revokes it from PUBLIC on the database it creates.
	@printf "ALTER ROLE pgaas_reader PASSWORD '%s';\nALTER ROLE pgaas_reader SET default_transaction_read_only = on;\nGRANT CONNECT ON DATABASE pgaas TO pgaas_reader;\n" \
	  "$$(kubectl -n $(NS) get secret pgaas-secrets -o jsonpath='{.data.PGAAS_DB_PASSWORD}' | base64 -d)" \
	  | $(PSQL) -d pgaas

## PGaas's writable metadata database. Runs on every deploy: creates what is missing (also on a volume
## made by an older version, whose first-start scripts had no metadata database) and sets the password.
metadata-db:
	$(PSQL) -d pgaas < db/metadata.sql
	@printf "ALTER ROLE pgaas_app PASSWORD '%s';\n" \
	  "$$(kubectl -n $(NS) get secret pgaas-secrets -o jsonpath='{.data.PGAAS_METADATA_PASSWORD}' | base64 -d)" \
	  | $(PSQL) -d pgaas

## The login that creates managed databases ("Managed databases" in the UI) on this same Postgres.
provisioner-db:
	$(PSQL) -d pgaas < db/provisioner.sql
	@printf "ALTER ROLE pgaas_provisioner PASSWORD '%s';\n" \
	  "$$(kubectl -n $(NS) get secret pgaas-secrets -o jsonpath='{.data.PGAAS_PROVISIONING_ADMIN_PASSWORD}' | base64 -d)" \
	  | $(PSQL) -d pgaas

deploy: kind-load secrets
	@# The old single Postgres must be moved first: its headless Service "postgres" cannot become the new one in place.
	@if kubectl -n $(NS) get statefulset/postgres >/dev/null 2>&1; then \
	  echo "infra-$(ENV) still runs the old single Postgres: run make migrate-to-cnpg ENV=$(ENV) first"; exit 1; fi
	@kubectl get crd clusters.postgresql.cnpg.io >/dev/null 2>&1 || { echo "No CloudNativePG operator: run make cnpg-operator first"; exit 1; }
	@# Postgres first, then the databases and roles, then PGaas, which needs them to start.
	kubectl apply -k $(OVERLAY) -l app.kubernetes.io/name=postgres
	$(MAKE) db-ready db-seed metadata-db provisioner-db
	@# Same image tag after a rebuild: if PGaas was already running, restart it so the pods pick up the new image.
	@existed=$$(kubectl -n $(NS) get deploy/pgaas -o name 2>/dev/null); \
	  kubectl apply -k $(OVERLAY) && \
	  if [ -n "$$existed" ]; then kubectl -n $(NS) rollout restart deploy/pgaas; fi
	kubectl -n $(NS) rollout status deploy/pgaas --timeout=300s
	@echo "Now: make port-forward ENV=$(ENV)  ->  http://localhost:$(LOCAL_PORT)  (user admin, password: make admin-password ENV=$(ENV))"

## Once per environment: copy the old single Postgres (StatefulSet "postgres") into the new cluster, every database
## and role with its password, then remove the old one. Its volume (data-postgres-0) is kept as a backup.
## Writes made to the old Postgres while the copy runs (a minute or two) are not copied: PGaas is stopped meanwhile,
## stop the apps too if that matters.
migrate-to-cnpg: kind-load secrets
	@kubectl -n $(NS) get statefulset/postgres >/dev/null 2>&1 || { echo "No old Postgres in $(NS): nothing to migrate"; exit 1; }
	@kubectl get crd clusters.postgresql.cnpg.io >/dev/null 2>&1 || { echo "No CloudNativePG operator: run make cnpg-operator first"; exit 1; }
	-kubectl -n $(NS) scale deploy/pgaas --replicas=0
	@# The overlay plus the import component; the Service "postgres" is left out until the old one is gone.
	@mkdir -p deploy/.migrate && printf 'resources: [../overlays/%s]\ncomponents: [../components/import-old-postgres]\n' \
	  "$(ENV)" > deploy/.migrate/kustomization.yaml
	kubectl kustomize deploy/.migrate > deploy/.migrate/all.yaml
	kubectl apply -l 'app.kubernetes.io/name=postgres,!pgaas.dev/leader-service' -f deploy/.migrate/all.yaml
	rm -r deploy/.migrate
	$(MAKE) db-ready
	@# Role memberships (pgaas_reader in pg_monitor, pgaas_provisioner in the roles it created) are not copied:
	@# the old superuser granted them and is no longer one. Grant them again as the new superuser.
	kubectl -n $(NS) exec postgres-0 -- psql -U pgaas_admin -d postgres -Atc "\
	  SELECT format('GRANT %I TO %I WITH ADMIN %s, INHERIT %s, SET %s;', r.rolname, m.rolname, \
	    bool_or(a.admin_option)::text, bool_or(a.inherit_option)::text, bool_or(a.set_option)::text) \
	  FROM pg_auth_members a JOIN pg_roles r ON r.oid = a.roleid JOIN pg_roles m ON m.oid = a.member \
	  WHERE m.rolname NOT LIKE 'pg\_%' GROUP BY r.rolname, m.rolname" | $(PSQL) -d postgres
	kubectl -n $(NS) delete statefulset/postgres service/postgres
	$(MAKE) deploy
	@echo "Migrated. The old volume stays as a backup: kubectl -n $(NS) delete pvc data-postgres-0 once all is well."

## Which pod is the leader and which the standby, and whether the standby is streaming.
db-status:
	@kubectl -n $(NS) get pods -l cnpg.io/cluster=pgaas-db -L cnpg.io/instanceRole -o wide
	@$(PSQL) -d postgres -c "SELECT application_name AS standby, state, sync_state, replay_lag FROM pg_stat_replication"

## Delete the leader pod and watch the standby take over; the old leader comes back as the new standby.
failover-test:
	@old=$(PRIMARY); echo "Leader now: $$old, deleting it"; kubectl -n $(NS) delete pod $$old --wait=false; \
	  for i in $$(seq 1 60); do new=$(PRIMARY); \
	    if [ -n "$$new" ] && [ "$$new" != "$$old" ]; then echo "New leader after ~$${i}s: $$new"; break; fi; sleep 1; done
	kubectl -n $(NS) wait cluster/pgaas-db --for=condition=Ready --timeout=300s
	@$(MAKE) --no-print-directory db-status

status:
	kubectl -n $(NS) get pods,svc,pvc -o wide

port-forward:
	kubectl -n $(NS) port-forward svc/pgaas $(LOCAL_PORT):8090

## Managed databases from the laptop (always the leader) (psql, DBeaver, an app run locally): localhost:$(DB_LOCAL_PORT).
## Inside the cluster apps use postgres.$(NS).svc.cluster.local:5432 instead.
db-port-forward:
	kubectl -n $(NS) port-forward svc/postgres $(DB_LOCAL_PORT):5432

## The first admin's password. Change it in the UI (click your name) after the first login.
admin-password:
	@kubectl -n $(NS) get secret pgaas-secrets -o jsonpath='{.data.PGAAS_ADMIN_PASSWORD}' | base64 -d; echo

## The client secret Heimdall showed once when the app "pgaas" was registered (Heimdall → My apps).
heimdall-secret:
	@kubectl apply -f $(OVERLAY)/namespace.yaml >/dev/null
	@printf "Heimdall client secret for pgaas: "; stty -echo 2>/dev/null; read secret; stty echo 2>/dev/null; echo; \
	  test -n "$$secret" || { echo "no secret given"; exit 1; }; \
	  kubectl -n $(NS) create secret generic pgaas-heimdall --from-literal=PGAAS_HEIMDALL_CLIENT_SECRET="$$secret" \
	    --dry-run=client -o yaml | kubectl apply -f - >/dev/null && echo "secret/pgaas-heimdall saved"
	@kubectl -n $(NS) rollout restart deploy/pgaas >/dev/null 2>&1 || true

## The namespace is shared with the other infra apps, so only PGaas's own objects go: the manifests, the volume
## (StatefulSets keep theirs), the Secret and the init scripts.
undeploy:
	kubectl -n $(NS) delete -k deploy/base --ignore-not-found
	kubectl -n $(NS) delete pvc -l cnpg.io/cluster=pgaas-db --ignore-not-found
	kubectl -n $(NS) delete secret/pgaas-secrets secret/pgaas-db-owner --ignore-not-found
