package dev.pgaas.pg;

import com.zaxxer.hikari.HikariDataSource;
import com.zaxxer.hikari.HikariPoolMXBean;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Read-only view of the PostgreSQL server behind the configured datasource.
 * Every query here reads catalog / statistics views only; the pool itself is
 * configured read-only, so nothing can be written even by mistake.
 */
@Service
public class PgInfoService {

    private final JdbcTemplate jdbc;
    private final DataSource dataSource;

    public PgInfoService(JdbcTemplate jdbc, DataSource dataSource) {
        this.jdbc = jdbc;
        this.dataSource = dataSource;
    }

    public Map<String, Object> server() {
        return jdbc.queryForMap("""
                SELECT current_database()                                   AS database,
                       current_setting('server_version')                    AS version,
                       version()                                            AS version_full,
                       coalesce(host(inet_server_addr()), 'local socket')   AS host,
                       inet_server_port()                                   AS port,
                       current_user                                         AS "user",
                       pg_is_in_recovery()                                  AS in_recovery,
                       pg_postmaster_start_time()                           AS started_at,
                       date_trunc('second', now() - pg_postmaster_start_time())::text AS uptime,
                       pg_size_pretty(pg_database_size(current_database())) AS size,
                       pg_encoding_to_char(d.encoding)                      AS encoding,
                       current_setting('TimeZone')                          AS timezone,
                       current_setting('max_connections')::int              AS max_connections,
                       (SELECT count(*) FROM pg_stat_activity)::int         AS connections,
                       current_setting('transaction_read_only')             AS session_read_only
                  FROM pg_database d
                 WHERE d.datname = current_database()
                """);
    }

    public Map<String, Object> pool() {
        Map<String, Object> out = new LinkedHashMap<>();
        if (!(dataSource instanceof HikariDataSource hikari)) {
            out.put("type", dataSource.getClass().getSimpleName());
            return out;
        }
        out.put("name", hikari.getPoolName());
        out.put("type", "HikariCP");
        out.put("jdbcUrl", hikari.getJdbcUrl());
        out.put("username", hikari.getUsername());
        out.put("readOnly", hikari.isReadOnly());
        out.put("maximumPoolSize", hikari.getMaximumPoolSize());
        out.put("minimumIdle", hikari.getMinimumIdle());
        out.put("connectionTimeoutMs", hikari.getConnectionTimeout());
        out.put("idleTimeoutMs", hikari.getIdleTimeout());
        out.put("maxLifetimeMs", hikari.getMaxLifetime());
        HikariPoolMXBean mx = hikari.getHikariPoolMXBean();
        if (mx != null) {
            out.put("active", mx.getActiveConnections());
            out.put("idle", mx.getIdleConnections());
            out.put("total", mx.getTotalConnections());
            out.put("waiting", mx.getThreadsAwaitingConnection());
        }
        return out;
    }

    public List<Map<String, Object>> databases() {
        return jdbc.queryForList("""
                SELECT d.datname                                AS name,
                       pg_get_userbyid(d.datdba)                AS owner,
                       pg_encoding_to_char(d.encoding)          AS encoding,
                       pg_size_pretty(pg_database_size(d.oid))  AS size,
                       coalesce(s.numbackends, 0)               AS connections,
                       d.datallowconn                           AS allow_conn
                  FROM pg_database d
                  LEFT JOIN pg_stat_database s ON s.datid = d.oid
                 WHERE NOT d.datistemplate
                 ORDER BY pg_database_size(d.oid) DESC
                """);
    }

    public List<Map<String, Object>> activity() {
        return jdbc.queryForList("""
                SELECT pid,
                       usename                                       AS "user",
                       datname                                       AS database,
                       coalesce(application_name, '')                AS application,
                       coalesce(host(client_addr), 'local')          AS client,
                       coalesce(state, '')                           AS state,
                       coalesce(wait_event_type || ':' || wait_event, '') AS waiting_on,
                       coalesce(date_trunc('second', now() - query_start)::text, '') AS running_for,
                       left(regexp_replace(coalesce(query, ''), '\\s+', ' ', 'g'), 80) AS query
                  FROM pg_stat_activity
                 WHERE backend_type = 'client backend'
                   AND coalesce(application_name, '') <> 'pgaas'  -- PGaas's own pool; see /api/pool
                 ORDER BY query_start DESC NULLS LAST
                """);
    }

    public List<Map<String, Object>> tables() {
        return jdbc.queryForList("""
                SELECT schemaname                                           AS schema,
                       relname                                              AS "table",
                       n_live_tup                                           AS live_rows,
                       n_dead_tup                                           AS dead_rows,
                       pg_size_pretty(pg_total_relation_size(relid))        AS total_size,
                       coalesce(greatest(last_vacuum, last_autovacuum)::timestamp(0)::text, 'never')   AS last_vacuum,
                       coalesce(greatest(last_analyze, last_autoanalyze)::timestamp(0)::text, 'never') AS last_analyze
                  FROM pg_stat_user_tables
                 ORDER BY pg_total_relation_size(relid) DESC
                 LIMIT 25
                """);
    }

    public List<Map<String, Object>> settings() {
        return jdbc.queryForList("""
                SELECT name, setting, coalesce(unit, '') AS unit, category
                  FROM pg_settings
                 WHERE name IN ('max_connections', 'shared_buffers', 'work_mem',
                                'maintenance_work_mem', 'effective_cache_size',
                                'wal_level', 'max_wal_size', 'checkpoint_timeout',
                                'autovacuum', 'statement_timeout',
                                'idle_in_transaction_session_timeout',
                                'default_transaction_read_only', 'listen_addresses',
                                'ssl', 'log_min_duration_statement')
                 ORDER BY category, name
                """);
    }
}
