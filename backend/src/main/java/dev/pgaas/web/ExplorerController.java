package dev.pgaas.web;

import dev.pgaas.pg.ExplorerService;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Data for the explorer tabs. GET only. */
@RestController
@RequestMapping("/api/explorer")
public class ExplorerController {

    private final ExplorerService explorer;

    public ExplorerController(ExplorerService explorer) {
        this.explorer = explorer;
    }

    @GetMapping("/tables")
    public List<Map<String, Object>> tables() {
        return explorer.tables();
    }

    @GetMapping("/schemas")
    public List<Map<String, Object>> schemas() {
        return explorer.schemas();
    }

    @GetMapping("/tables/{schema}/{table}")
    public Map<String, Object> table(@PathVariable String schema, @PathVariable String table) {
        List<Map<String, Object>> columns = explorer.columns(schema, table);
        if (columns.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "no table " + schema + "." + table);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("schema", schema);
        out.put("table", table);
        out.put("columns", columns);
        out.put("indexes", explorer.indexes(schema, table));
        return out;
    }

    @GetMapping("/operations")
    public List<Map<String, Object>> operations(
            @RequestParam(required = false) String schema,
            @RequestParam(required = false) String table,
            @RequestParam(defaultValue = "5") int limit) {
        if ((schema == null) != (table == null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "give both schema and table, or neither");
        }
        return explorer.operations(schema, table, Math.clamp(limit, 1, 50));
    }
}
