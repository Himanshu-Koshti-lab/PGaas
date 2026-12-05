-- PGaas's own writable database: logins, sessions and provisioning jobs (PGAAS_METADATA_*).
-- Safe to run again: creates only what is missing. The local password 'app' is for the Docker demo;
-- `make deploy` sets a random one in Kubernetes.
SELECT 'CREATE ROLE pgaas_app LOGIN PASSWORD ''app'''
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pgaas_app') \gexec
SELECT 'CREATE DATABASE pgaas_meta OWNER pgaas_app'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'pgaas_meta') \gexec
-- Only PGaas itself connects; the dashboard shows it locked to pgaas_reader.
REVOKE ALL ON DATABASE pgaas_meta FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE pgaas_meta TO pgaas_app;
