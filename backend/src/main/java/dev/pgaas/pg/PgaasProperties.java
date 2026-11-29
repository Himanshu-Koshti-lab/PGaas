package dev.pgaas.pg;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * PGaas settings.
 *
 * @param serverName          id shown for the server behind spring.datasource
 * @param perDatabasePoolMax  pool size for each extra database opened on a server
 * @param serverPoolMax       pool size for each extra server's own database
 * @param servers             other Postgres servers to watch, besides spring.datasource
 */
@ConfigurationProperties("pgaas")
public record PgaasProperties(
        @DefaultValue("pgaas") String serverName,
        @DefaultValue("3") int perDatabasePoolMax,
        @DefaultValue("5") int serverPoolMax,
        @DefaultValue List<ServerConfig> servers) {

    /**
     * One more server to watch. Use a login that can at least connect; PGaas reads only, whatever
     * the login is allowed to do, because every pool is read-only.
     *
     * @param id       short id used in URLs (?server=), lowercase letters, digits and dashes
     * @param url      jdbc:postgresql://host:port/database
     */
    public record ServerConfig(String id, String url, String username, String password) {}
}
