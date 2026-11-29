package dev.pgaas.web;

import dev.pgaas.pg.ServerRegistry;
import dev.pgaas.pg.ExplorerService;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Data for the Tables section. GET only; optional {@code server} and {@code db} pick the database. */
@RestController
@RequestMapping("/api/explorer")
public class ExplorerController {

    private final ExplorerService explorer;
    private final ServerRegistry registry;

    public ExplorerController(ExplorerService explorer, ServerRegistry registry) {
        this.explorer = explorer;
        this.registry = registry;
    }

    private JdbcTemplate jdbc(String server, String db) {
        return registry.resolve(server, db).jdbc();
    }

    @GetMapping("/tables")
    public List<Map<String, Object>> tables(@RequestParam(required = false) String server, @RequestParam(required = false) String db) {
        return explorer.tables(jdbc(server, db));
    }

    @GetMapping("/schemas")
    public List<Map<String, Object>> schemas(@RequestParam(required = false) String server, @RequestParam(required = false) String db) {
        return explorer.schemas(jdbc(server, db));
    }

    @GetMapping("/tables/{schema}/{table}")
    public Map<String, Object> table(@PathVariable String schema, @PathVariable String table,
                                     @RequestParam(required = false) String server,
                                     @RequestParam(required = false) String db) {
        JdbcTemplate jdbc = jdbc(server, db);
        List<Map<String, Object>> columns = explorer.columns(jdbc, schema, table);
        if (columns.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "no table " + schema + "." + table);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("schema", schema);
        out.put("table", table);
        out.put("columns", columns);
        out.put("indexes", explorer.indexes(jdbc, schema, table));
        return out;
    }

    @GetMapping("/operations")
    public List<Map<String, Object>> operations(
            @RequestParam(required = false) String server,
            @RequestParam(required = false) String db,
            @RequestParam(required = false) String schema,
            @RequestParam(required = false) String table,
            @RequestParam(defaultValue = "5") int limit) {
        if ((schema == null) != (table == null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "give both schema and table, or neither");
        }
        return explorer.operations(jdbc(server, db), schema, table, Math.clamp(limit, 1, 50));
    }
}
