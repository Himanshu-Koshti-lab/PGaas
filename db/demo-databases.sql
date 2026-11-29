-- Extra databases so the dashboard has something to choose between.
CREATE DATABASE inventory;
CREATE DATABASE archive;
-- archive is off limits to PGaas: the dashboard shows it, locked.
REVOKE CONNECT ON DATABASE archive FROM PUBLIC;

\connect inventory
GRANT USAGE ON SCHEMA public TO pgaas_reader;
CREATE TABLE warehouses (id serial PRIMARY KEY, city text NOT NULL);
CREATE TABLE products (id bigserial PRIMARY KEY, sku text UNIQUE NOT NULL, name text NOT NULL, price numeric(10,2));
CREATE TABLE stock (product_id bigint REFERENCES products, warehouse_id int REFERENCES warehouses, qty int NOT NULL DEFAULT 0,
                    PRIMARY KEY (product_id, warehouse_id));
INSERT INTO warehouses (city) VALUES ('Pune'), ('Bengaluru'), ('Delhi');
INSERT INTO products (sku, name, price) SELECT 'SKU-' || g, 'product ' || g, round((random() * 900 + 100)::numeric, 2) FROM generate_series(1, 2000) g;
INSERT INTO stock SELECT p.id, w.id, (random() * 500)::int FROM products p CROSS JOIN warehouses w;
ANALYZE;
