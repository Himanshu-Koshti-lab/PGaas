-- The login PGaas creates managed databases with (PGAAS_PROVISIONING_ADMIN_USER), for the kind setup,
-- where the managed databases live on the same Postgres. Not a superuser: it may create roles and
-- databases, and is made a member (SET, INHERIT) of every role it creates, so it can make them owners.
-- Safe to run again. `make provisioner-db` runs it and sets the password from the Secret.
SELECT 'CREATE ROLE pgaas_provisioner LOGIN CREATEDB CREATEROLE'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pgaas_provisioner') \gexec
ALTER ROLE pgaas_provisioner CREATEDB CREATEROLE;
ALTER ROLE pgaas_provisioner SET createrole_self_grant = 'set, inherit';
-- It connects to the "postgres" database. Explicit, because CloudNativePG revokes CONNECT from PUBLIC there.
GRANT CONNECT ON DATABASE postgres TO pgaas_provisioner;
