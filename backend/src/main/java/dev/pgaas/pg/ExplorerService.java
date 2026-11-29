package dev.pgaas.pg;

import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Read-only queries behind the explorer tabs: tables, schema (columns and indexes)
 * and recent operations. Table names are always bound as parameters, never concatenated.
 */
@Service
public class ExplorerService {

    private final JdbcTemplate jdbc;

    public ExplorerService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<Map<String, Object>> tables() {
        return jdbc.queryForList("""
                SELECT t.schemaname                                        AS schema,
                       t.relname                                           AS "table",
                       t.n_live_tup                                        AS rows,
                       t.n_dead_tup                                        AS dead_rows,
                       pg_total_relation_size(t.relid)                     AS total_bytes,
                       pg_size_pretty(pg_total_relation_size(t.relid))     AS total_size,
                       pg_size_pretty(pg_indexes_size(t.relid))            AS index_size,
                       (SELECT count(*) FROM pg_attribute a
                         WHERE a.attrelid = t.relid AND a.attnum > 0 AND NOT a.attisdropped)::int AS columns,
                       t.n_tup_ins                                         AS inserts,
                       t.n_tup_upd                                         AS updates,
                       t.n_tup_del                                         AS deletes,
                       t.seq_scan                                          AS seq_scans,
                       coalesce(t.idx_scan, 0)                             AS idx_scans
                  FROM pg_stat_user_tables t
                 ORDER BY pg_total_relation_size(t.relid) DESC, t.schemaname, t.relname
                """);
    }

    public List<Map<String, Object>> schemas() {
        return jdbc.queryForList("""
                SELECT n.nspname                                   AS schema,
                       pg_get_userbyid(n.nspowner)                 AS owner,
                       count(c.oid) FILTER (WHERE c.relkind IN ('r', 'p'))::int AS tables,
                       count(c.oid) FILTER (WHERE c.relkind IN ('v', 'm'))::int AS views,
                       pg_size_pretty(coalesce(sum(pg_total_relation_size(c.oid))
                                      FILTER (WHERE c.relkind IN ('r', 'p', 'm')), 0)::bigint) AS size
                  FROM pg_namespace n
                  LEFT JOIN pg_class c ON c.relnamespace = n.oid
                 WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
                   AND n.nspname NOT LIKE 'pg_temp_%' AND n.nspname NOT LIKE 'pg_toast_temp_%'
                 GROUP BY n.oid, n.nspname, n.nspowner
                 ORDER BY n.nspname
                """);
    }

    public List<Map<String, Object>> columns(String schema, String table) {
        return jdbc.queryForList("""
                SELECT a.attnum                                    AS position,
                       a.attname                                   AS "column",
                       format_type(a.atttypid, a.atttypmod)        AS type,
                       NOT a.attnotnull                            AS nullable,
                       coalesce(pg_get_expr(d.adbin, d.adrelid), '') AS "default",
                       EXISTS (SELECT 1 FROM pg_constraint k
                                WHERE k.conrelid = c.oid AND k.contype = 'p'
                                  AND a.attnum = ANY (k.conkey))  AS primary_key,
                       coalesce((SELECT string_agg(fn.nspname || '.' || fc.relname || '(' || fa.attname || ')', ', ')
                                   FROM pg_constraint k
                                   JOIN pg_class fc     ON fc.oid = k.confrelid
                                   JOIN pg_namespace fn ON fn.oid = fc.relnamespace
                                   JOIN pg_attribute fa ON fa.attrelid = k.confrelid
                                                       AND fa.attnum = k.confkey[array_position(k.conkey, a.attnum)]
                                  WHERE k.conrelid = c.oid AND k.contype = 'f'
                                    AND a.attnum = ANY (k.conkey)), '') AS "references"
                  FROM pg_attribute a
                  JOIN pg_class c     ON c.oid = a.attrelid
                  JOIN pg_namespace n ON n.oid = c.relnamespace
                  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
                 WHERE n.nspname = ? AND c.relname = ? AND a.attnum > 0 AND NOT a.attisdropped
                 ORDER BY a.attnum
                """, schema, table);
    }

    public List<Map<String, Object>> indexes(String schema, String table) {
        return jdbc.queryForList("""
                SELECT i.relname                                     AS name,
                       ix.indisprimary                               AS primary_key,
                       ix.indisunique                                AS "unique",
                       pg_size_pretty(pg_relation_size(ix.indexrelid)) AS size,
                       coalesce(s.idx_scan, 0)                       AS scans,
                       pg_get_indexdef(ix.indexrelid)                AS definition
                  FROM pg_index ix
                  JOIN pg_class i     ON i.oid = ix.indexrelid
                  JOIN pg_class c     ON c.oid = ix.indrelid
                  JOIN pg_namespace n ON n.oid = c.relnamespace
                  LEFT JOIN pg_stat_user_indexes s ON s.indexrelid = ix.indexrelid
                 WHERE n.nspname = ? AND c.relname = ?
                 ORDER BY ix.indisprimary DESC, i.relname
                """, schema, table);
    }

    /**
     * The most recent operations, newest first. Postgres keeps no history of statements, so this
     * merges the timestamps it does keep: the last statement of every other client session
     * (pg_stat_activity) and each table's last vacuum, analyze, sequential scan and index scan
     * (pg_stat_user_tables). PGaaS's own sessions are left out. With schema and table given,
     * only operations on that table are returned.
     */
    public List<Map<String, Object>> operations(String schema, String table, int limit) {
        return jdbc.queryForList("""
                WITH ops AS (
                    SELECT a.query_start                                     AS at,
                           CASE WHEN a.state = 'active' THEN 'running' ELSE 'query' END AS kind,
                           coalesce(a.usename, '')                           AS "user",
                           coalesce(nullif(a.application_name, ''), host(a.client_addr), 'local') AS source,
                           left(regexp_replace(a.query, '\\s+', ' ', 'g'), 160) AS detail
                      FROM pg_stat_activity a
                     WHERE a.backend_type = 'client backend'
                       AND a.pid <> pg_backend_pid()
                       AND a.datname = current_database()
                       AND coalesce(a.application_name, '') <> 'pgaas'
                       AND a.query_start IS NOT NULL
                       AND coalesce(a.query, '') <> ''
                       AND (CAST(? AS text) IS NULL OR a.query ILIKE '%' || CAST(? AS text) || '%')
                    UNION ALL
                    SELECT e.at, e.kind, '', 'postgres', t.schemaname || '.' || t.relname
                      FROM pg_stat_user_tables t
                     CROSS JOIN LATERAL (VALUES
                               (t.last_vacuum,      'vacuum'),
                               (t.last_autovacuum,  'autovacuum'),
                               (t.last_analyze,     'analyze'),
                               (t.last_autoanalyze, 'autoanalyze'),
                               (t.last_seq_scan,    'seq scan'),
                               (t.last_idx_scan,    'index scan')) AS e(at, kind)
                     WHERE e.at IS NOT NULL
                       AND (CAST(? AS text) IS NULL OR t.schemaname = CAST(? AS text))
                       AND (CAST(? AS text) IS NULL OR t.relname = CAST(? AS text))
                )
                SELECT at::timestamptz(0)::text                            AS at,
                       date_trunc('second', now() - at)::text              AS ago,
                       kind, "user", source, detail
                  FROM ops
                 ORDER BY ops.at DESC
                 LIMIT ?
                """, table, table, schema, schema, table, table, limit);
    }
}
