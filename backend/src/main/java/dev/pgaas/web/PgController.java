package dev.pgaas.web;

import dev.pgaas.pg.DashboardService;
import dev.pgaas.pg.FlowService;
import dev.pgaas.pg.MapService;
import dev.pgaas.pg.PgServer.Db;
import dev.pgaas.pg.ServerRegistry;
import dev.pgaas.pg.PgInfoService;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Read-only API: GET endpoints only, no user-supplied SQL. Endpoints take an optional {@code server}
 * (a configured server id, default the one behind spring.datasource) and {@code db} (a database on
 * it, default the server's configured database).
 */
@RestController
@RequestMapping("/api")
public class PgController {

    private final PgInfoService pg;
    private final ServerRegistry registry;
    private final DashboardService dashboard;
    private final FlowService flow;
    private final MapService map;

    public PgController(PgInfoService pg, ServerRegistry registry, DashboardService dashboard, FlowService flow, MapService map) {
        this.pg = pg;
        this.registry = registry;
        this.dashboard = dashboard;
        this.flow = flow;
        this.map = map;
    }

    /** Every server at a glance; servers that are down are listed with the error. */
    @GetMapping("/servers")
    public List<Map<String, Object>> servers() {
        return dashboard.servers();
    }

    /** One server's summary and its databases. */
    @GetMapping("/dashboard")
    public Map<String, Object> dashboard(@RequestParam(required = false) String server) {
        return dashboard.dashboard(registry.server(server));
    }

    @GetMapping("/status")
    public Map<String, Object> status(@RequestParam(required = false) String server, @RequestParam(required = false) String db) {
        Db d = registry.resolve(server, db);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("server", pg.server(d.jdbc()));
        out.put("pool", pg.pool(d.dataSource()));
        return out;
    }

    @GetMapping("/server")
    public Map<String, Object> server(@RequestParam(required = false) String server, @RequestParam(required = false) String db) {
        return pg.server(registry.resolve(server, db).jdbc());
    }

    @GetMapping("/pool")
    public Map<String, Object> pool(@RequestParam(required = false) String server, @RequestParam(required = false) String db) {
        return pg.pool(registry.resolve(server, db).dataSource());
    }

    @GetMapping("/databases")
    public List<Map<String, Object>> databases(@RequestParam(required = false) String server) {
        return pg.databases(registry.server(server).primary().jdbc());
    }

    @GetMapping("/activity")
    public List<Map<String, Object>> activity(@RequestParam(required = false) String server, @RequestParam(required = false) String db) {
        return pg.activity(registry.resolve(server, db).jdbc());
    }

    /** One server's connection map: apps → databases, and its leader → standbys. */
    @GetMapping("/map")
    public Map<String, Object> map(@RequestParam(required = false) String server) {
        return map.map(registry.server(server));
    }

    /** A database's Live flow: apps, cumulative counters, busiest tables, WAL position and replication. */
    @GetMapping("/flow")
    public Map<String, Object> flow(@RequestParam(required = false) String server, @RequestParam(required = false) String db) {
        return flow.flow(registry.resolve(server, db).jdbc());
    }

    @GetMapping("/tables")
    public List<Map<String, Object>> tables(@RequestParam(required = false) String server, @RequestParam(required = false) String db) {
        return pg.tables(registry.resolve(server, db).jdbc());
    }

    @GetMapping("/settings")
    public List<Map<String, Object>> settings(@RequestParam(required = false) String server, @RequestParam(required = false) String db) {
        return pg.settings(registry.resolve(server, db).jdbc());
    }
}
