package dev.pgaas.web;

import dev.pgaas.pg.DashboardService;
import dev.pgaas.pg.DatabaseRegistry;
import dev.pgaas.pg.DatabaseRegistry.Db;
import dev.pgaas.pg.PgInfoService;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Read-only API: GET endpoints only, no user-supplied SQL. Every endpoint takes an optional
 * {@code db}: the database to read, defaulting to the configured one.
 */
@RestController
@RequestMapping("/api")
public class PgController {

    private final PgInfoService pg;
    private final DatabaseRegistry registry;
    private final DashboardService dashboard;

    public PgController(PgInfoService pg, DatabaseRegistry registry, DashboardService dashboard) {
        this.pg = pg;
        this.registry = registry;
        this.dashboard = dashboard;
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard() {
        return dashboard.dashboard();
    }

    @GetMapping("/status")
    public Map<String, Object> status(@RequestParam(required = false) String db) {
        Db d = registry.resolve(db);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("server", pg.server(d.jdbc()));
        out.put("pool", pg.pool(d.dataSource()));
        return out;
    }

    @GetMapping("/server")
    public Map<String, Object> server(@RequestParam(required = false) String db) {
        return pg.server(registry.resolve(db).jdbc());
    }

    @GetMapping("/pool")
    public Map<String, Object> pool(@RequestParam(required = false) String db) {
        return pg.pool(registry.resolve(db).dataSource());
    }

    @GetMapping("/databases")
    public List<Map<String, Object>> databases() {
        return pg.databases(registry.primary().jdbc());
    }

    @GetMapping("/activity")
    public List<Map<String, Object>> activity(@RequestParam(required = false) String db) {
        return pg.activity(registry.resolve(db).jdbc());
    }

    @GetMapping("/tables")
    public List<Map<String, Object>> tables(@RequestParam(required = false) String db) {
        return pg.tables(registry.resolve(db).jdbc());
    }

    @GetMapping("/settings")
    public List<Map<String, Object>> settings(@RequestParam(required = false) String db) {
        return pg.settings(registry.resolve(db).jdbc());
    }
}
