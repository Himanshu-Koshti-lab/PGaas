package dev.pgaas.pg;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

/**
 * One Postgres server: the pool for its configured database, plus a small pool per other database,
 * opened on first use. Every pool copies the settings of the server's own pool (credentials,
 * read-only enforcement, application name) apart from the database name and size. Only databases
 * the login may connect to are opened, so names from requests never reach a JDBC URL unchecked.
 */
public class PgServer implements AutoCloseable {

    /** A database on this server and the pool that reaches it. */
    public record Db(String server, String name, HikariDataSource dataSource, JdbcTemplate jdbc, boolean primary) {}

    private static final Pattern URL = Pattern.compile("^(jdbc:postgresql://([^/?]+)/)([^?]*)(\\?.*)?$");

    private final String id;
    private final String address;
    private final Db primary;
    private final int perDatabasePoolMax;
    private final boolean ownsPrimaryPool;
    private final Map<String, Db> others = new ConcurrentHashMap<>();

    PgServer(String id, HikariDataSource pool, int perDatabasePoolMax, boolean ownsPrimaryPool) {
        Matcher m = matchUrl(pool.getJdbcUrl());
        this.id = id;
        this.address = m.group(2);
        String database = URLDecoder.decode(m.group(3), StandardCharsets.UTF_8);
        this.primary = new Db(id, database, pool, new JdbcTemplate(pool), true);
        this.perDatabasePoolMax = perDatabasePoolMax;
        this.ownsPrimaryPool = ownsPrimaryPool;
    }

    static Matcher matchUrl(String url) {
        Matcher m = URL.matcher(url);
        if (!m.matches() || m.group(3).isBlank()) {
            throw new IllegalStateException("PGaas needs a jdbc:postgresql://host[:port]/database URL, got " + url);
        }
        return m;
    }

    public String id() {
        return id;
    }

    /** host:port as configured. */
    public String address() {
        return address;
    }

    public Db primary() {
        return primary;
    }

    /** The database to serve a request; blank means the configured one. */
    public Db resolve(String name) {
        if (name == null || name.isBlank() || name.equals(primary.name())) {
            return primary;
        }
        Db open = others.get(name);
        if (open != null) {
            return open;
        }
        if (!connectable(name)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND,
                    "no database '" + name + "' on server '" + id + "' that PGaas may connect to");
        }
        return others.computeIfAbsent(name, this::open);
    }

    /** Names of the databases with an open pool, the configured one first. */
    public List<String> openDatabases() {
        return Stream.concat(Stream.of(primary.name()), others.keySet().stream().sorted()).toList();
    }

    private boolean connectable(String name) {
        Boolean ok = primary.jdbc().queryForObject("""
                SELECT EXISTS (SELECT 1 FROM pg_database
                                WHERE datname = ? AND datallowconn AND NOT datistemplate
                                  AND has_database_privilege(datname, 'CONNECT'))
                """, Boolean.class, name);
        return Boolean.TRUE.equals(ok);
    }

    private Db open(String name) {
        HikariDataSource base = primary.dataSource();
        Matcher m = matchUrl(base.getJdbcUrl());
        String encoded = URLEncoder.encode(name, StandardCharsets.UTF_8).replace("+", "%20");
        HikariConfig cfg = copy(base, m.group(1) + encoded + (m.group(4) == null ? "" : m.group(4)),
                base.getPoolName() + "-" + name, perDatabasePoolMax);
        cfg.setUsername(base.getUsername());
        cfg.setPassword(base.getPassword());
        HikariDataSource ds = new HikariDataSource(cfg);
        return new Db(id, name, ds, new JdbcTemplate(ds), false);
    }

    /** A pool config with every setting of {@code base}, pointed at another URL and sized small. */
    static HikariConfig copy(HikariDataSource base, String url, String poolName, int max) {
        HikariConfig cfg = new HikariConfig();
        base.copyStateTo(cfg);
        cfg.setJdbcUrl(url);
        cfg.setPoolName(poolName);
        cfg.setMaximumPoolSize(max);
        cfg.setMinimumIdle(0);
        cfg.setIdleTimeout(60_000);
        cfg.setConnectionTimeout(3_000);
        cfg.setInitializationFailTimeout(-1); // start even if the server is down; requests then fail and say so
        cfg.setRegisterMbeans(false);
        return cfg;
    }

    @Override
    public void close() {
        others.values().forEach(db -> db.dataSource().close());
        if (ownsPrimaryPool) {
            primary.dataSource().close();
        }
    }
}
