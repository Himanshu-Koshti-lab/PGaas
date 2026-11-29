package dev.pgaas.pg;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Every Postgres server PGaas watches: the one behind spring.datasource first, then those listed
 * under pgaas.servers. Pools for the listed servers copy the read-only settings of the configured
 * pool and start without connecting, so a server that is down does not stop PGaas.
 */
@Component
public class ServerRegistry implements DisposableBean {

    private static final Pattern ID = Pattern.compile("[a-z0-9][a-z0-9-]{0,39}");

    private final PgServer primary;
    private final Map<String, PgServer> servers = new LinkedHashMap<>();

    public ServerRegistry(DataSource dataSource, PgaasProperties props) throws SQLException {
        HikariDataSource hikari = dataSource instanceof HikariDataSource h ? h : dataSource.unwrap(HikariDataSource.class);
        this.primary = new PgServer(checkId(props.serverName()), hikari, props.perDatabasePoolMax(), false);
        servers.put(primary.id(), primary);
        for (PgaasProperties.ServerConfig s : props.servers()) {
            String id = checkId(s.id());
            if (servers.containsKey(id)) {
                throw new IllegalStateException("pgaas.servers: id '" + id + "' is used twice");
            }
            PgServer.matchUrl(s.url());
            HikariConfig cfg = PgServer.copy(hikari, s.url(), hikari.getPoolName() + "@" + id, props.serverPoolMax());
            cfg.setUsername(s.username());
            cfg.setPassword(s.password());
            servers.put(id, new PgServer(id, new HikariDataSource(cfg), props.perDatabasePoolMax(), true));
        }
    }

    private static String checkId(String id) {
        if (id == null || !ID.matcher(id).matches()) {
            throw new IllegalStateException("PGaas server id must be lowercase letters, digits and dashes, got " + id);
        }
        return id;
    }

    public PgServer primary() {
        return primary;
    }

    public Collection<PgServer> all() {
        return servers.values();
    }

    /** The server to serve a request; blank means the configured one. */
    public PgServer server(String id) {
        if (id == null || id.isBlank()) {
            return primary;
        }
        PgServer s = servers.get(id);
        if (s == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "no server '" + id + "'");
        }
        return s;
    }

    public PgServer.Db resolve(String server, String db) {
        return server(server).resolve(db);
    }

    @Override
    public void destroy() {
        new ArrayList<>(servers.values()).forEach(PgServer::close);
    }
}
