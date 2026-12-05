# Run PGaas in the local kind cluster (see deploy/ and the README's "Kubernetes (kind)" section).
#   make deploy         build image → load into kind → secrets + init scripts → apply → wait
#   make port-forward   open http://localhost:8102
#   make admin-password show the first admin's password (user "admin")
#   make undeploy       delete everything, data included

KIND_CLUSTER ?= learn
NS           := pgaas
VERSION      := 0.8.0
IMAGE        := pgaas:$(VERSION)
LOCAL_PORT   ?= 8102

.PHONY: image kind-load secrets db-init metadata-db deploy status port-forward admin-password undeploy

image:
	docker build -t $(IMAGE) .

kind-load: image
	kind load docker-image $(IMAGE) --name $(KIND_CLUSTER)

SECRET_KEYS := POSTGRES_PASSWORD PGAAS_DB_PASSWORD PGAAS_METADATA_PASSWORD PGAAS_ADMIN_PASSWORD

## Random passwords, created once. Existing keys are never regenerated (Postgres keeps the first ones);
## keys added by a newer version are filled in.
secrets:
	@kubectl apply -f deploy/00-namespace.yaml >/dev/null
	@kubectl -n $(NS) get secret pgaas-secrets >/dev/null 2>&1 || kubectl -n $(NS) create secret generic pgaas-secrets
	@for key in $(SECRET_KEYS); do \
	  if [ -z "$$(kubectl -n $(NS) get secret pgaas-secrets -o jsonpath="{.data.$$key}")" ]; then \
	    kubectl -n $(NS) patch secret pgaas-secrets --type merge \
	      -p "{\"stringData\":{\"$$key\":\"$$(openssl rand -hex 24)\"}}" >/dev/null && echo "pgaas-secrets: added $$key"; \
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

deploy: kind-load secrets db-init
	@# Postgres first, then the metadata database, then PGaas, which needs it to start.
	kubectl apply -f deploy/00-namespace.yaml -f deploy/10-postgres.yaml
	kubectl -n $(NS) rollout status statefulset/postgres --timeout=180s
	$(MAKE) metadata-db
	@# Same image tag after a rebuild: if PGaas was already running, restart it so the pods pick up the new image.
	@existed=$$(kubectl -n $(NS) get deploy/pgaas -o name 2>/dev/null); \
	  kubectl apply -f deploy/ && \
	  if [ -n "$$existed" ]; then kubectl -n $(NS) rollout restart deploy/pgaas; fi
	kubectl -n $(NS) rollout status deploy/pgaas --timeout=300s
	@echo "Now: make port-forward  ->  http://localhost:$(LOCAL_PORT)  (user admin, password: make admin-password)"

status:
	kubectl -n $(NS) get pods,svc,pvc -o wide

port-forward:
	kubectl -n $(NS) port-forward svc/pgaas $(LOCAL_PORT):8090

## The first admin's password. Change it in the UI (click your name) after the first login.
admin-password:
	@kubectl -n $(NS) get secret pgaas-secrets -o jsonpath='{.data.PGAAS_ADMIN_PASSWORD}' | base64 -d; echo

undeploy:
	kubectl delete namespace $(NS) --ignore-not-found
