# Run PGaas in the local kind cluster (see deploy/ and the README's "Kubernetes (kind)" section).
#   make deploy         build image → load into kind → secrets + init scripts → apply → wait
#   make port-forward   open http://localhost:8102
#   make undeploy       delete everything, data included

KIND_CLUSTER ?= learn
NS           := pgaas
VERSION      := 0.8.0
IMAGE        := pgaas:$(VERSION)
LOCAL_PORT   ?= 8102

.PHONY: image kind-load secrets db-init deploy status port-forward undeploy

image:
	docker build -t $(IMAGE) .

kind-load: image
	kind load docker-image $(IMAGE) --name $(KIND_CLUSTER)

## Random passwords, created once. Not regenerated on later runs: Postgres keeps the first ones.
secrets:
	@kubectl apply -f deploy/00-namespace.yaml >/dev/null
	@if kubectl -n $(NS) get secret pgaas-secrets >/dev/null 2>&1; then echo "secret/pgaas-secrets exists, keeping it"; else \
	  kubectl -n $(NS) create secret generic pgaas-secrets \
	    --from-literal=POSTGRES_PASSWORD=$$(openssl rand -hex 24) \
	    --from-literal=PGAAS_DB_PASSWORD=$$(openssl rand -hex 24); fi

## Postgres first-start scripts, from the same files docker-compose uses (numbered: they run in name order).
db-init:
	kubectl -n $(NS) create configmap pgaas-db-init \
	  --from-file=01-init.sql=db/init.sql \
	  --from-file=02-demo-databases.sql=db/demo-databases.sql \
	  --from-file=03-reader-password.sh=deploy/postgres-init/03-reader-password.sh \
	  --dry-run=client -o yaml | kubectl apply -f -

deploy: kind-load secrets db-init
	@# Same image tag after a rebuild: if PGaas was already running, restart it so the pods pick up the new image.
	@existed=$$(kubectl -n $(NS) get deploy/pgaas -o name 2>/dev/null); \
	  kubectl apply -f deploy/ && \
	  if [ -n "$$existed" ]; then kubectl -n $(NS) rollout restart deploy/pgaas; fi
	kubectl -n $(NS) rollout status statefulset/postgres --timeout=180s
	kubectl -n $(NS) rollout status deploy/pgaas --timeout=300s
	@echo "Now: make port-forward  ->  http://localhost:$(LOCAL_PORT)"

status:
	kubectl -n $(NS) get pods,svc,pvc -o wide

port-forward:
	kubectl -n $(NS) port-forward svc/pgaas $(LOCAL_PORT):8090

undeploy:
	kubectl delete namespace $(NS) --ignore-not-found
