package dev.pgaas.pg;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Service;

/**
 * One server's connection map: which apps are connected to which database right now (client sessions grouped by
 * application and database, with their state), every database on the server, and its replication (leader and
 * standbys). Read from pg_stat_activity, pg_database and pg_stat_replication; nothing is kept between calls.
 */
@Service
public class MapService {
    private final DashboardService dashboard;

    public MapService(DashboardService dashboard) {
        this.dashboard = dashboard;
    }

    public Map<String, Object> map(PgServer pg) {
        var jdbc = pg.primary().jdbc();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("at", System.currentTimeMillis());
        Map<String, Object> server = new LinkedHashMap<>(jdbc.queryForMap("""
                SELECT current_setting('server_version')                     AS version,
                       pg_is_in_recovery()                                    AS in_recovery,
                       date_trunc('second', now() - pg_postmaster_start_time())::text AS uptime,
                       (SELECT count(*) FROM pg_stat_activity
                         WHERE backend_type = 'client backend')::int          AS connections,
                       current_setting('max_connections')::int                AS max_connections
                """));
        server.put("id", pg.id());
        server.put("address", pg.address());
        out.put("server", server);
        // One row per (application, database). An app is named by its application_name, or by its login role when
        // the driver leaves the default one (every JDBC app says "PostgreSQL JDBC Driver"). PGaas's own pools are
        // included: it is a client like any other.
        out.put("links", jdbc.queryForList("""
                SELECT CASE WHEN coalesce(application_name, '') IN ('', 'PostgreSQL JDBC Driver', 'node-postgres')
                            THEN coalesce(usename, 'unnamed') ELSE application_name END   AS app,
                       string_agg(DISTINCT nullif(application_name, ''), ', ')              AS drivers,
                       datname                                                              AS database,
                       string_agg(DISTINCT usename, ', ')                                   AS users,
                       string_agg(DISTINCT coalesce(host(client_addr), 'local'), ', ')       AS clients,
                       count(*)::int                                                        AS sessions,
                       count(*) FILTER (WHERE state = 'active')::int                        AS active,
                       count(*) FILTER (WHERE state = 'idle')::int                          AS idle,
                       count(*) FILTER (WHERE state LIKE 'idle in transaction%')::int        AS in_transaction,
                       count(*) FILTER (WHERE wait_event_type = 'Lock')::int                AS waiting,
                       coalesce(max(extract(epoch FROM now() - xact_start))
                                FILTER (WHERE state <> 'idle'), 0)::int                     AS longest_tx_s,
                       date_trunc('second', now() - min(backend_start))::text               AS connected_for
                  FROM pg_stat_activity
                 WHERE backend_type = 'client backend'
                   AND datname IS NOT NULL
                 GROUP BY app, datname
                 ORDER BY app, datname
                """));
        out.put("databases", jdbc.queryForList("""
                SELECT d.datname                                              AS name,
                       pg_get_userbyid(d.datdba)                              AS owner,
                       d.datallowconn                                         AS allow_connections,
                       d.datallowconn AND has_database_privilege(d.oid, 'CONNECT') AS accessible,
                       CASE WHEN has_database_privilege(d.oid, 'CONNECT')
                            THEN pg_size_pretty(pg_database_size(d.oid)) ELSE '' END AS size,
                       coalesce(s.numbackends, 0)                             AS connections,
                       d.datconnlimit                                         AS connection_limit,
                       coalesce(s.deadlocks, 0)                               AS deadlocks
                  FROM pg_database d
                  LEFT JOIN pg_stat_database s ON s.datid = d.oid
                 WHERE NOT d.datistemplate
                 ORDER BY d.datname
                """));
        out.put("replication", dashboard.replication(jdbc));
        return out;
    }
}
