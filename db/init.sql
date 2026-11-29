-- Read-only role PGaas connects as. pg_monitor lets it see every session in pg_stat_activity.
CREATE ROLE pgaas_reader LOGIN PASSWORD 'reader';
ALTER ROLE pgaas_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE pgaas TO pgaas_reader;
GRANT pg_monitor TO pgaas_reader;
GRANT USAGE ON SCHEMA public TO pgaas_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO pgaas_reader;

-- A little sample data so `tables` has something to show.
CREATE TABLE customers (id bigserial PRIMARY KEY, name text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE orders (id bigserial PRIMARY KEY, customer_id bigint REFERENCES customers, total numeric(10,2), created_at timestamptz DEFAULT now());
INSERT INTO customers (name) SELECT 'customer ' || g FROM generate_series(1, 5000) g;
INSERT INTO orders (customer_id, total) SELECT (random() * 4999 + 1)::bigint, round((random() * 500)::numeric, 2) FROM generate_series(1, 50000);
ANALYZE;
