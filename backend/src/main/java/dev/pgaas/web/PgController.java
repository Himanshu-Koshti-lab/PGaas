package dev.pgaas.web;

import dev.pgaas.pg.PgInfoService;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Read-only API: GET endpoints only, no user-supplied SQL. */
@RestController
@RequestMapping("/api")
public class PgController {

    private final PgInfoService pg;

    public PgController(PgInfoService pg) {
        this.pg = pg;
    }

    @GetMapping("/status")
    public Map<String, Object> status() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("server", pg.server());
        out.put("pool", pg.pool());
        return out;
    }

    @GetMapping("/server")
    public Map<String, Object> server() {
        return pg.server();
    }

    @GetMapping("/pool")
    public Map<String, Object> pool() {
        return pg.pool();
    }

    @GetMapping("/databases")
    public List<Map<String, Object>> databases() {
        return pg.databases();
    }

    @GetMapping("/activity")
    public List<Map<String, Object>> activity() {
        return pg.activity();
    }

    @GetMapping("/tables")
    public List<Map<String, Object>> tables() {
        return pg.tables();
    }

    @GetMapping("/settings")
    public List<Map<String, Object>> settings() {
        return pg.settings();
    }
}
