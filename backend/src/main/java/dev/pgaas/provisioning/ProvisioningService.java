package dev.pgaas.provisioning;

import jakarta.annotation.PostConstruct;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
@ConditionalOnProperty(name = "pgaas.provisioning.enabled", havingValue = "true")
class ProvisioningService {
    private static final Logger log = LoggerFactory.getLogger(ProvisioningService.class);

    record Instance(UUID id, String name, String status) {
        String database() {
            return "pgaas_" + id.toString().replace("-", "");
        }
    }

    record ConnectionDetails(String endpoint, String database, String username, String password) {}

    private final JdbcTemplate metadata;
    private final JdbcTemplate admin;
    private final TransactionTemplate transaction;
    private final String endpoint;
    private final byte[] passwordKey;

    ProvisioningService(Environment env) {
        var catalog = dataSource(env, "metadata");
        metadata = new JdbcTemplate(catalog);
        transaction = new TransactionTemplate(new DataSourceTransactionManager(catalog));
        admin = new JdbcTemplate(dataSource(env, "admin"));
        endpoint = required(env, "endpoint");
        passwordKey = Base64.getDecoder().decode(required(env, "password-key"));
        if (passwordKey.length < 32 || isRepeatedByte(passwordKey)) {
            throw new IllegalArgumentException("Provisioning password key must contain at least 32 random bytes");
        }
    }

    // Catches placeholder keys such as all zeros, which would make every derived password guessable.
    private static boolean isRepeatedByte(byte[] key) {
        for (byte b : key) {
            if (b != key[0]) return false;
        }
        return true;
    }

    static String required(Environment env, String setting) {
        String value = env.getRequiredProperty("pgaas.provisioning." + setting);
        if (value.isBlank()) throw new IllegalArgumentException("Missing provisioning setting: " + setting);
        return value;
    }

    private static DriverManagerDataSource dataSource(Environment env, String role) {
        return new DriverManagerDataSource(required(env, role + "-url"),
                required(env, role + "-user"), required(env, role + "-password"));
    }

    @PostConstruct
    void initialize() {
        metadata.execute("""
                CREATE TABLE IF NOT EXISTS pgaas_instances (
                    id uuid PRIMARY KEY,
                    name text NOT NULL,
                    request_key text UNIQUE NOT NULL,
                    status text NOT NULL CHECK (status IN ('Provisioning', 'Ready', 'Failed')),
                    created_at timestamptz NOT NULL DEFAULT now()
                )
                """);
    }

    Instance enqueue(String name, String key) {
        metadata.update("""
                INSERT INTO pgaas_instances (id, name, request_key, status)
                VALUES (?, ?, ?, 'Provisioning') ON CONFLICT (request_key) DO NOTHING
                """, UUID.randomUUID(), name, key);
        return metadata.queryForObject("""
                SELECT id, name, status FROM pgaas_instances WHERE request_key = ?
                """, ProvisioningService::instance, key);
    }

    List<Instance> list() {
        return metadata.query("""
                SELECT id, name, status FROM pgaas_instances ORDER BY created_at DESC, id
                """, ProvisioningService::instance);
    }

    Instance find(UUID id) {
        return metadata.query("SELECT id, name, status FROM pgaas_instances WHERE id = ?",
                ProvisioningService::instance, id).stream().findFirst().orElse(null);
    }

    ConnectionDetails details(Instance instance) {
        return new ConnectionDetails(endpoint, instance.database(), instance.database(), password(instance));
    }

    @Scheduled(fixedDelay = 2000)
    void provisionNext() {
        transaction.executeWithoutResult(ignored -> {
            var jobs = metadata.query("""
                    SELECT id, name, status FROM pgaas_instances WHERE status = 'Provisioning'
                    ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
                    """, ProvisioningService::instance);
            if (jobs.isEmpty()) return;
            Instance instance = jobs.getFirst();
            String status = "Ready";
            try {
                provision(instance);
            } catch (RuntimeException failure) {
                // Driver exception messages can contain statements with credentials.
                log.warn("Provisioning failed for instance {} ({})", instance.id(), failure.getClass().getSimpleName());
                status = "Failed";
            }
            metadata.update("UPDATE pgaas_instances SET status = ? WHERE id = ?", status, instance.id());
        });
    }

    private void provision(Instance instance) {
        // Identifiers come solely from a generated UUID; the password uses the base64url alphabet.
        String database = instance.database();
        // A restarted worker can resume after any completed DDL step.
        if (!Boolean.TRUE.equals(admin.queryForObject(
                "SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = ?)", Boolean.class, database))) {
            admin.execute("CREATE ROLE " + database + " LOGIN PASSWORD '" + password(instance) + "'");
        }
        if (!Boolean.TRUE.equals(admin.queryForObject(
                "SELECT EXISTS (SELECT FROM pg_database WHERE datname = ?)", Boolean.class, database))) {
            admin.execute("CREATE DATABASE " + database + " OWNER " + database + " ALLOW_CONNECTIONS false");
        }
        admin.execute("REVOKE ALL ON DATABASE " + database + " FROM PUBLIC");
        admin.execute("ALTER DATABASE " + database + " ALLOW_CONNECTIONS true");
    }

    private String password(Instance instance) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(passwordKey, "HmacSHA256"));
            return Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(mac.doFinal(instance.database().getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Unable to derive database credential", e);
        }
    }

    private static Instance instance(ResultSet rs, int row) throws SQLException {
        return new Instance(rs.getObject("id", UUID.class), rs.getString("name"), rs.getString("status"));
    }
}
