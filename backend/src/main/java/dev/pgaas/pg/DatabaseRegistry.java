package dev.pgaas.pg;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Hands out a read-only pool per database on the server. The configured datasource serves its own
 * database; any other database gets a small pool, opened on first use, that copies every setting of
 * the configured one (credentials, read-only enforcement, application name) except the database name
 * and size. Only databases the user may connect to are opened, so names from requests never reach a
 * JDBC URL unchecked.
 */
@Component
public class DatabaseRegistry implements DisposableBean {

    /** A database and the pool that reaches it. */
    public record Db(String name, HikariDataSource dataSource, JdbcTemplate jdbc, boolean primary) {}

    private static final Pattern URL = Pattern.compile("^(jdbc:postgresql://[^/?]+/)([^?]*)(\\?.*)?$");

    private final Db primary;
    private final int poolMax;
    private final Map<String, Db> others = new ConcurrentHashMap<>();

    public DatabaseRegistry(DataSource dataSource, @Value("${pgaas.per-database-pool-max:3}") int poolMax)
            throws SQLException {
        HikariDataSource hikari = dataSource instanceof HikariDataSource h ? h : dataSource.unwrap(HikariDataSource.class);
        Matcher m = URL.matcher(hikari.getJdbcUrl());
        if (!m.matches() || m.group(2).isBlank()) {
            throw new IllegalStateException("PGaas needs a jdbc:postgresql://host[:port]/database URL, got " + hikari.getJdbcUrl());
        }
        String name = java.net.URLDecoder.decode(m.group(2), StandardCharsets.UTF_8);
        this.primary = new Db(name, hikari, new JdbcTemplate(hikari), true);
        this.poolMax = poolMax;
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
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "no database '" + name + "' that PGaas may connect to");
        }
        return others.computeIfAbsent(name, this::open);
    }

    /** Names of the databases with an open pool, the configured one first. */
    public List<String> openDatabases() {
        return java.util.stream.Stream.concat(
                java.util.stream.Stream.of(primary.name()), others.keySet().stream().sorted()).toList();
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
        HikariConfig cfg = new HikariConfig();
        primary.dataSource().copyStateTo(cfg);
        Matcher m = URL.matcher(primary.dataSource().getJdbcUrl());
        m.matches();
        String encoded = URLEncoder.encode(name, StandardCharsets.UTF_8).replace("+", "%20");
        cfg.setJdbcUrl(m.group(1) + encoded + (m.group(3) == null ? "" : m.group(3)));
        cfg.setPoolName(primary.dataSource().getPoolName() + "-" + name);
        cfg.setMaximumPoolSize(poolMax);
        cfg.setMinimumIdle(0);
        cfg.setIdleTimeout(60_000);
        cfg.setRegisterMbeans(false);
        HikariDataSource ds = new HikariDataSource(cfg);
        return new Db(name, ds, new JdbcTemplate(ds), false);
    }

    @Override
    public void destroy() {
        others.values().forEach(db -> db.dataSource().close());
    }
}
