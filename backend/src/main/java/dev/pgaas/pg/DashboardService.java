package dev.pgaas.pg;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Dashboard data: every server at a glance, and every database on one server. */
@Service
public class DashboardService {

    /** How long one server may take to answer before it is reported as not responding. */
    private static final Duration SERVER_TIMEOUT = Duration.ofSeconds(4);

    private final ServerRegistry servers;

    public DashboardService(ServerRegistry servers) {
        this.servers = servers;
    }

    /** One row per server, queried in parallel; a server that is down gets status "down" and the error. */
    public List<Map<String, Object>> servers() {
        try (ExecutorService pool = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Map.Entry<PgServer, Future<Map<String, Object>>>> calls = servers.all().stream()
                    .map(s -> Map.entry(s, pool.submit(() -> summary(s.primary().jdbc()))))
                    .toList();
            long deadline = System.nanoTime() + SERVER_TIMEOUT.toNanos();
            return calls.stream().map(c -> {
                PgServer s = c.getKey();
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("id", s.id());
                row.put("address", s.address());
                row.put("database", s.primary().name());
                row.put("primary", s == servers.primary());
                row.put("open", s.openDatabases());
                try {
                    row.putAll(c.getValue().get(Math.max(0, deadline - System.nanoTime()), TimeUnit.NANOSECONDS));
                    row.put("status", "up");
                } catch (TimeoutException e) {
                    c.getValue().cancel(true);
                    row.put("status", "down");
                    row.put("error", "no answer within " + SERVER_TIMEOUT.toSeconds() + " s");
                } catch (ExecutionException e) {
                    row.put("status", "down");
                    row.put("error", rootMessage(e));
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    row.put("status", "down");
                    row.put("error", "interrupted");
                }
                return row;
            }).toList();
        }
    }

    private static String rootMessage(Throwable e) {
        Throwable t = e;
        while (t.getCause() != null && t.getCause() != t) {
            t = t.getCause();
        }
        return String.valueOf(t.getMessage());
    }

    private static Map<String, Object> summary(JdbcTemplate jdbc) {
        return jdbc.queryForMap(SERVER_SUMMARY);
    }

    private static final String SERVER_SUMMARY = """
                SELECT current_setting('server_version')                     AS version,
                       current_user                                           AS "user",
                       pg_is_in_recovery()                                    AS in_recovery,
                       date_trunc('second', now() - pg_postmaster_start_time())::text AS uptime,
                       (SELECT count(*) FROM pg_stat_activity
                         WHERE backend_type = 'client backend')::int          AS connections,
                       current_setting('max_connections')::int                AS max_connections,
                       (SELECT count(*) FROM pg_database WHERE NOT datistemplate)::int AS databases,
                       (SELECT sum(pg_database_size(oid)) FROM pg_database
                         WHERE NOT datistemplate
                           AND has_database_privilege(oid, 'CONNECT'))::bigint AS total_bytes,
                       pg_size_pretty((SELECT sum(pg_database_size(oid)) FROM pg_database
                                        WHERE NOT datistemplate
                                          AND has_database_privilege(oid, 'CONNECT'))::bigint) AS total_size,
                       (SELECT round(100.0 * sum(blks_hit) / nullif(sum(blks_hit) + sum(blks_read), 0), 1)
                          FROM pg_stat_database)                              AS cache_hit_pct,
                       (SELECT sum(xact_commit) FROM pg_stat_database)::bigint AS commits,
                       (SELECT sum(xact_rollback) FROM pg_stat_database)::bigint AS rollbacks,
                       (SELECT sum(deadlocks) FROM pg_stat_database)::bigint  AS deadlocks
                """;

    /** One server in detail: its summary and every database on it. */
    public Map<String, Object> dashboard(PgServer pg) {
        var jdbc = pg.primary().jdbc();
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
        server.put("id", pg.id());
        server.put("address", pg.address());
        out.put("server", server);
        out.put("primary", pg.primary().name());
        out.put("open", pg.openDatabases());
        out.put("databases", databases);
        out.put("replication", replication(jdbc));
        return out;
    }

    /**
     * Who is leader and who is standby, seen from the server PGaas is connected to. On a leader:
     * itself plus every standby streaming from it (pg_stat_replication). On a standby: itself plus the
     * leader it follows (pg_stat_wal_receiver). A server without replication is "standalone".
     * Instance names come from CloudNativePG's application_name in primary_conninfo (readable by
     * pg_read_all_settings, which pgaas_reader has through pg_monitor); elsewhere the IP address.
     */
    Map<String, Object> replication(JdbcTemplate jdbc) {
        Map<String, Object> self = new LinkedHashMap<>(jdbc.queryForMap("""
                SELECT coalesce(substring((SELECT setting FROM pg_settings WHERE name = 'primary_conninfo')
                                          FROM 'application_name=([^ ]+)'),
                                host(inet_server_addr()), 'this server')                  AS name,
                       coalesce(host(inet_server_addr()), 'local socket')                 AS host,
                       pg_is_in_recovery()                                                AS in_recovery,
                       date_trunc('second', now() - pg_postmaster_start_time())::text     AS uptime
                """));
        boolean standby = Boolean.TRUE.equals(self.remove("in_recovery"));
        Map<String, Object> out = new LinkedHashMap<>();
        if (standby) {
            self.put("role", "standby");
            List<Map<String, Object>> upstream = jdbc.queryForList("""
                    SELECT coalesce(sender_host, 'unknown') AS name,
                           sender_host                      AS host,
                           status                           AS state,
                           'leader'                         AS role
                      FROM pg_stat_wal_receiver
                    """);
            Map<String, Object> lag = jdbc.queryForMap("""
                    SELECT coalesce(pg_wal_lsn_diff(pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn()), 0)::bigint AS lag_bytes,
                           date_trunc('second', now() - pg_last_xact_replay_timestamp())::text AS last_replayed_ago
                    """);
            self.putAll(lag);
            out.put("role", "standby");
            out.put("leader", upstream.isEmpty() ? null : upstream.getFirst());
            out.put("standbys", List.of(self));
            return out;
        }
        List<Map<String, Object>> standbys = jdbc.queryForList("""
                SELECT application_name                                               AS name,
                       coalesce(host(client_addr), 'local')                           AS host,
                       'standby'                                                      AS role,
                       state,
                       sync_state                                                     AS sync,
                       coalesce(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn), 0)::bigint AS lag_bytes,
                       coalesce(round(extract(epoch FROM replay_lag) * 1000), 0)::bigint AS lag_ms,
                       date_trunc('second', now() - backend_start)::text              AS streaming_for
                  FROM pg_stat_replication
                 ORDER BY application_name
                """);
        self.put("role", "leader");
        out.put("role", standbys.isEmpty() ? "standalone" : "leader");
        out.put("leader", self);
        out.put("standbys", standbys);
        return out;
    }
}
