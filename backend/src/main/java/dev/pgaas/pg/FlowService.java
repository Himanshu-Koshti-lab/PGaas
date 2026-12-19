package dev.pgaas.pg;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * One snapshot for a database's Live flow: who is connected (sessions grouped by application), the database's
 * cumulative counters, its busiest tables' cumulative row counters, the server's WAL position and its replication.
 * Counters only grow, so the UI turns two snapshots into rates; nothing is kept here between calls.
 */
@Service
public class FlowService {
    private final DashboardService dashboard;

    public FlowService(DashboardService dashboard) {
        this.dashboard = dashboard;
    }

    public Map<String, Object> flow(JdbcTemplate jdbc) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("at", System.currentTimeMillis());
        out.put("database", jdbc.queryForMap("""
                SELECT current_database()                   AS name,
                       coalesce(xact_commit, 0)             AS commits,
                       coalesce(xact_rollback, 0)           AS rollbacks,
                       coalesce(tup_returned, 0) + coalesce(tup_fetched, 0) AS rows_read,
                       coalesce(tup_inserted, 0)            AS rows_inserted,
                       coalesce(tup_updated, 0)             AS rows_updated,
                       coalesce(tup_deleted, 0)             AS rows_deleted,
                       coalesce(blks_hit, 0)                AS blocks_hit,
                       coalesce(blks_read, 0)               AS blocks_read
                  FROM pg_stat_database
                 WHERE datname = current_database()
                """));
        // Sessions by application. "busy" = started or finished something in the last 2 s (a long query that is
        // still running does not count): the UI shares the database's transactions out by it, since Postgres keeps
        // no per-application counters.
        out.put("apps", jdbc.queryForList("""
                SELECT coalesce(nullif(application_name, ''), usename, 'unnamed')         AS name,
                       string_agg(DISTINCT usename, ', ')                                   AS users,
                       string_agg(DISTINCT coalesce(host(client_addr), 'local'), ', ')       AS clients,
                       count(*)::int                                                        AS sessions,
                       count(*) FILTER (WHERE state = 'active')::int                        AS active,
                       count(*) FILTER (WHERE state LIKE 'idle in transaction%')::int        AS in_transaction,
                       count(*) FILTER (WHERE wait_event_type = 'Lock')::int                AS waiting,
                       count(*) FILTER (WHERE state_change > now() - interval '2 seconds')::int AS busy
                  FROM pg_stat_activity
                 WHERE backend_type = 'client backend'
                   AND datname = current_database()
                   AND coalesce(application_name, '') <> 'pgaas'
                 GROUP BY 1
                 ORDER BY busy DESC, sessions DESC, name
                 LIMIT 12
                """));
        out.put("tables", jdbc.queryForList("""
                SELECT schemaname                                                AS schema,
                       relname                                                   AS name,
                       coalesce(seq_tup_read, 0) + coalesce(idx_tup_fetch, 0)    AS rows_read,
                       coalesce(n_tup_ins, 0) + coalesce(n_tup_upd, 0) + coalesce(n_tup_del, 0) AS rows_written,
                       n_live_tup                                                AS live_rows
                  FROM pg_stat_user_tables
                 ORDER BY coalesce(seq_tup_read, 0) + coalesce(idx_tup_fetch, 0)
                          + coalesce(n_tup_ins, 0) + coalesce(n_tup_upd, 0) + coalesce(n_tup_del, 0) DESC, relname
                 LIMIT 12
                """));
        // Server-wide (WAL is per server, not per database): bytes written so far on a leader.
        out.put("wal_bytes", jdbc.queryForObject("""
                SELECT CASE WHEN pg_is_in_recovery() THEN NULL
                            ELSE pg_wal_lsn_diff(pg_current_wal_lsn(), '0/0')::bigint END
                """, Long.class));
        out.put("replication", dashboard.replication(jdbc));
        return out;
    }
}
