package dev.pgaas.pg;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;

/** Server-wide view for the dashboard: every database with its activity, read through the configured pool. */
@Service
public class DashboardService {

    private final DatabaseRegistry registry;

    public DashboardService(DatabaseRegistry registry) {
        this.registry = registry;
    }

    public Map<String, Object> dashboard() {
        var jdbc = registry.primary().jdbc();
        Map<String, Object> server = jdbc.queryForMap("""
                SELECT current_setting('server_version')                     AS version,
                       coalesce(host(inet_server_addr()), 'local socket')     AS host,
                       inet_server_port()                                     AS port,
                       pg_is_in_recovery()                                    AS in_recovery,
                       date_trunc('second', now() - pg_postmaster_start_time())::text AS uptime,
                       (SELECT count(*) FROM pg_stat_activity
                         WHERE backend_type = 'client backend')::int          AS connections,
                       current_setting('max_connections')::int                AS max_connections,
                       (SELECT count(*) FROM pg_database WHERE NOT datistemplate)::int AS databases,
                       pg_size_pretty((SELECT sum(pg_database_size(oid)) FROM pg_database
                                        WHERE NOT datistemplate
                                          AND has_database_privilege(oid, 'CONNECT'))::bigint) AS total_size
                """);
        List<Map<String, Object>> databases = jdbc.queryForList("""
                SELECT d.datname                                              AS name,
                       pg_get_userbyid(d.datdba)                              AS owner,
                       pg_encoding_to_char(d.encoding)                        AS encoding,
                       d.datallowconn AND has_database_privilege(d.oid, 'CONNECT') AS accessible,
                       CASE WHEN has_database_privilege(d.oid, 'CONNECT') THEN pg_database_size(d.oid) END AS size_bytes,
                       CASE WHEN has_database_privilege(d.oid, 'CONNECT')
                            THEN pg_size_pretty(pg_database_size(d.oid)) ELSE '' END AS size,
                       coalesce(s.numbackends, 0)                             AS connections,
                       d.datconnlimit                                         AS connection_limit,
                       coalesce(s.xact_commit, 0)                             AS commits,
                       coalesce(s.xact_rollback, 0)                           AS rollbacks,
                       round(100.0 * s.blks_hit / nullif(s.blks_hit + s.blks_read, 0), 1) AS cache_hit_pct,
                       coalesce(s.deadlocks, 0)                               AS deadlocks,
                       coalesce(s.tup_inserted, 0)                            AS rows_inserted,
                       coalesce(s.tup_updated, 0)                             AS rows_updated,
                       coalesce(s.tup_deleted, 0)                             AS rows_deleted,
                       pg_size_pretty(coalesce(s.temp_bytes, 0))              AS temp_used
                  FROM pg_database d
                  LEFT JOIN pg_stat_database s ON s.datid = d.oid
                 WHERE NOT d.datistemplate
                 ORDER BY d.datname
                """);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("server", server);
        out.put("primary", registry.primary().name());
        out.put("open", registry.openDatabases());
        out.put("databases", databases);
        return out;
    }
}
