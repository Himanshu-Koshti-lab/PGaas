# Run PGaas in the local kind cluster (see deploy/ and docs/deployment.md).
# ENV picks the environment (default dev): namespace infra-$(ENV), manifests deploy/overlays/$(ENV)/.
#   make deploy         build image → load into kind → secrets + init scripts → apply → wait
#   make port-forward   open http://localhost:8102
#   make admin-password show the first admin's password (user "admin")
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
VERSION      := 0.14.1
IMAGE        := pgaas:$(VERSION)
AGENT_IMAGE  := pgaas-agent:$(VERSION)
# Local ports per environment: dev 8102, qa 8202, prod 8302.
LOCAL_PORT   ?= $(if $(filter qa,$(ENV)),8202,$(if $(filter prod,$(ENV)),8302,8102))
DB_LOCAL_PORT ?= $(if $(filter qa,$(ENV)),25432,$(if $(filter prod,$(ENV)),35432,15432))

.PHONY: image agent-image kind-load secrets db-init metadata-db provisioner-db deploy db-port-forward status port-forward admin-password undeploy

image:
	docker build -t $(IMAGE) .

## The agent apps run next to themselves to receive their database credentials (see agent/README.md).
agent-image:
	docker build -t $(AGENT_IMAGE) agent/
	kind load docker-image $(AGENT_IMAGE) --name $(KIND_CLUSTER)

kind-load: image
	kind load docker-image $(IMAGE) --name $(KIND_CLUSTER)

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

## Postgres first-start scripts, from the same files docker-compose uses (numbered: they run in name order).
db-init:
	kubectl -n $(NS) create configmap pgaas-db-init \
	  --from-file=01-init.sql=db/init.sql \
	  --from-file=02-demo-databases.sql=db/demo-databases.sql \
	  --from-file=03-reader-password.sh=deploy/postgres-init/03-reader-password.sh \
	  --dry-run=client -o yaml | kubectl apply -f -

## PGaas's writable metadata database. Runs on every deploy: creates what is missing (also on a volume
## made by an older version, whose first-start scripts had no metadata database) and sets the password.
metadata-db:
	kubectl -n $(NS) exec -i postgres-0 -- psql -q -v ON_ERROR_STOP=1 -U pgaas_admin -d pgaas < db/metadata.sql
	@printf "ALTER ROLE pgaas_app PASSWORD '%s';\n" \
	  "$$(kubectl -n $(NS) get secret pgaas-secrets -o jsonpath='{.data.PGAAS_METADATA_PASSWORD}' | base64 -d)" \
	  | kubectl -n $(NS) exec -i postgres-0 -- psql -q -v ON_ERROR_STOP=1 -U pgaas_admin -d pgaas

## The login that creates managed databases ("Managed databases" in the UI) on this same Postgres.
provisioner-db:
	kubectl -n $(NS) exec -i postgres-0 -- psql -q -v ON_ERROR_STOP=1 -U pgaas_admin -d pgaas < db/provisioner.sql
	@printf "ALTER ROLE pgaas_provisioner PASSWORD '%s';\n" \
	  "$$(kubectl -n $(NS) get secret pgaas-secrets -o jsonpath='{.data.PGAAS_PROVISIONING_ADMIN_PASSWORD}' | base64 -d)" \
	  | kubectl -n $(NS) exec -i postgres-0 -- psql -q -v ON_ERROR_STOP=1 -U pgaas_admin -d pgaas

deploy: kind-load secrets db-init
	@# Postgres first, then the metadata database, then PGaas, which needs it to start.
	kubectl apply -k $(OVERLAY) -l app.kubernetes.io/name=postgres
	kubectl -n $(NS) rollout status statefulset/postgres --timeout=180s
	$(MAKE) metadata-db provisioner-db
	@# Same image tag after a rebuild: if PGaas was already running, restart it so the pods pick up the new image.
	@existed=$$(kubectl -n $(NS) get deploy/pgaas -o name 2>/dev/null); \
	  kubectl apply -k $(OVERLAY) && \
	  if [ -n "$$existed" ]; then kubectl -n $(NS) rollout restart deploy/pgaas; fi
	kubectl -n $(NS) rollout status deploy/pgaas --timeout=300s
	@echo "Now: make port-forward ENV=$(ENV)  ->  http://localhost:$(LOCAL_PORT)  (user admin, password: make admin-password ENV=$(ENV))"

status:
	kubectl -n $(NS) get pods,svc,pvc -o wide

port-forward:
	kubectl -n $(NS) port-forward svc/pgaas $(LOCAL_PORT):8090

## Managed databases from the laptop (psql, DBeaver, an app run locally): localhost:$(DB_LOCAL_PORT).
## Inside the cluster apps use postgres.$(NS).svc.cluster.local:5432 instead.
db-port-forward:
	kubectl -n $(NS) port-forward svc/postgres $(DB_LOCAL_PORT):5432

## The first admin's password. Change it in the UI (click your name) after the first login.
admin-password:
	@kubectl -n $(NS) get secret pgaas-secrets -o jsonpath='{.data.PGAAS_ADMIN_PASSWORD}' | base64 -d; echo

## The namespace is shared with the other infra apps, so only PGaas's own objects go: the manifests, the volume
## (StatefulSets keep theirs), the Secret and the init scripts.
undeploy:
	kubectl -n $(NS) delete -k deploy/base --ignore-not-found
	kubectl -n $(NS) delete pvc -l app.kubernetes.io/name=postgres --ignore-not-found
	kubectl -n $(NS) delete secret/pgaas-secrets configmap/pgaas-db-init --ignore-not-found
