# Runs once, after db/init.sql and db/demo-databases.sql, when the Postgres volume is first created.
# Replaces the demo password of pgaas_reader (set in db/init.sql) with the one from the pgaas-secrets Secret.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v pw="$PGAAS_READER_PASSWORD" <<'SQL'
ALTER ROLE pgaas_reader PASSWORD :'pw';
SQL
