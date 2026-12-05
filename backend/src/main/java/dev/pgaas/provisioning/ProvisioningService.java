package dev.pgaas.provisioning;

import dev.pgaas.metadata.MetadataDb;
import jakarta.annotation.PostConstruct;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
@ConditionalOnProperty(name = "pgaas.provisioning.enabled", havingValue = "true")
class ProvisioningService {
    private static final Logger log = LoggerFactory.getLogger(ProvisioningService.class);

    /**
     * A requested database. {@code database} is the real database and owner-login name: for databases
     * made from the UI it is "<app>-<env>-<owner>-db"; older API requests by name got "pgaas_<id>".
     */
    record Instance(UUID id, String name, String app, String env, String owner, String database, String status) {}

    /** The database name for an app and environment, made by a signed-in user. */
    static String databaseName(String app, String env, String owner) {
        return app + "-" + env + "-" + owner.replaceAll("[._]", "-") + "-db";
    }

    private static final String COLUMNS = "id, name, app, env, owner, database, status";

    /** externalEndpoint: where people reach the same server from outside, e.g. a port-forward; may be null. */
    record ConnectionDetails(String endpoint, String externalEndpoint, String database, String username, String password) {}

    private final JdbcTemplate metadata;
    private final JdbcTemplate admin;
    private final TransactionTemplate transaction;
    private final String endpoint;
    private final byte[] passwordKey;
    private final MetadataDb metadataDb;
    private final List<String> environments;
    private final String monitorRole;
    private final String externalEndpoint;

    /** Postgres limits names to 63 bytes; only these characters ever reach a CREATE statement. */
    static final Pattern SAFE_NAME = Pattern.compile("[a-z][a-z0-9_-]{0,62}");

    ProvisioningService(MetadataDb metadataDb, Environment env) {
        admin = new JdbcTemplate(dataSource(env, "admin"));
        endpoint = required(env, "endpoint");
        passwordKey = Base64.getDecoder().decode(required(env, "password-key"));
        if (passwordKey.length < 32 || isRepeatedByte(passwordKey)) {
            throw new IllegalArgumentException("Provisioning password key must contain at least 32 random bytes");
        }
        environments = List.of(env.getProperty("pgaas.provisioning.environments", "dev,qa,stage,prod")
                .split("\\s*,\\s*"));
        if (environments.stream().anyMatch(e -> !e.matches("[a-z][a-z0-9]{0,9}"))) {
            throw new IllegalArgumentException("Provisioning environments: lowercase letters and digits, up to 10 each");
        }
        String monitor = env.getProperty("pgaas.provisioning.monitor-role", "");
        if (!monitor.isBlank() && !SAFE_NAME.matcher(monitor).matches()) {
            throw new IllegalArgumentException("Provisioning monitor role: lowercase letters, digits, '_' or '-'");
        }
        monitorRole = monitor.isBlank() ? null : monitor;
        String external = env.getProperty("pgaas.provisioning.external-endpoint", "");
        externalEndpoint = external.isBlank() ? null : external;
        // Jobs live in PGaas's metadata database, next to users and sessions.
        this.metadataDb = metadataDb;
        metadata = metadataDb == null ? null : metadataDb.jdbc();
        transaction = metadataDb == null ? null : metadataDb.transaction();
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
        metadataDb.locked(MetadataDb.SCHEMA_LOCK, jdbc -> {
            jdbc.execute("""
                    CREATE TABLE IF NOT EXISTS pgaas_instances (
                        id uuid PRIMARY KEY,
                        name text NOT NULL,
                        request_key text UNIQUE NOT NULL,
                        status text NOT NULL CHECK (status IN ('Provisioning', 'Ready', 'Failed')),
                        created_at timestamptz NOT NULL DEFAULT now()
                    )""");
            // 0.9.0: who asked for which app and environment, and the real database name.
            jdbc.execute("""
                    ALTER TABLE pgaas_instances
                        ADD COLUMN IF NOT EXISTS app text,
                        ADD COLUMN IF NOT EXISTS env text,
                        ADD COLUMN IF NOT EXISTS owner text,
                        ADD COLUMN IF NOT EXISTS database text""");
            jdbc.update("UPDATE pgaas_instances SET database = 'pgaas_' || replace(id::text, '-', '') WHERE database IS NULL");
            jdbc.execute("CREATE UNIQUE INDEX IF NOT EXISTS pgaas_instances_database ON pgaas_instances (database)");
        });
    }

    /** API clients that ask by name only, as in 0.7.0: the database is called pgaas_<id>. */
    Instance enqueue(String name, String key) {
        UUID id = UUID.randomUUID();
        metadata.update("""
                INSERT INTO pgaas_instances (id, name, request_key, status, database)
                VALUES (?, ?, ?, 'Provisioning', ?) ON CONFLICT DO NOTHING
                """, id, name, key, "pgaas_" + id.toString().replace("-", ""));
        return byKey(key);
    }

    /**
     * Get or create "<app>-<env>-<owner>-db". Asking again for a database that exists returns it (a
     * failed one is tried again); an Idempotency-Key already used for another database returns that one,
     * which the caller reports as a conflict.
     */
    Instance enqueue(String app, String env, String owner, String key) {
        String database = databaseName(app, env, owner);
        return transaction.execute(status -> {
            metadata.update("""
                    INSERT INTO pgaas_instances (id, name, request_key, status, app, env, owner, database)
                    VALUES (?, ?, ?, 'Provisioning', ?, ?, ?, ?) ON CONFLICT DO NOTHING
                    """, UUID.randomUUID(), database, key, app, env, owner, database);
            Instance byKey = byKey(key);
            if (byKey != null && !database.equals(byKey.database())) return byKey;
            metadata.update("UPDATE pgaas_instances SET status = 'Provisioning' WHERE database = ? AND status = 'Failed'",
                    database);
            return metadata.queryForObject("SELECT " + COLUMNS + " FROM pgaas_instances WHERE database = ?",
                    ProvisioningService::instance, database);
        });
    }

    private Instance byKey(String key) {
        return metadata.query("SELECT " + COLUMNS + " FROM pgaas_instances WHERE request_key = ?",
                ProvisioningService::instance, key).stream().findFirst().orElse(null);
    }

    List<Instance> list() {
        return metadata.query("SELECT " + COLUMNS + " FROM pgaas_instances ORDER BY created_at DESC, id",
                ProvisioningService::instance);
    }

    Instance find(UUID id) {
        return metadata.query("SELECT " + COLUMNS + " FROM pgaas_instances WHERE id = ?",
                ProvisioningService::instance, id).stream().findFirst().orElse(null);
    }

    List<String> environments() {
        return environments;
    }

    ConnectionDetails details(Instance instance) {
        return new ConnectionDetails(endpoint, externalEndpoint, instance.database(), instance.database(), password(instance));
    }

    @Scheduled(fixedDelay = 2000)
    void provisionNext() {
        transaction.executeWithoutResult(ignored -> {
            var jobs = metadata.query("""
                    SELECT %s FROM pgaas_instances WHERE status = 'Provisioning'
                    ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
                    """.formatted(COLUMNS), ProvisioningService::instance);
            if (jobs.isEmpty()) return;
            Instance instance = jobs.getFirst();
            String status = "Ready";
            try {
                provision(instance);
            } catch (RuntimeException failure) {
                // Driver exception messages can contain statements with credentials.
                // The SQLSTATE is safe to log and says why, e.g. 42501 for a missing privilege.
                String state = failure.getCause() instanceof SQLException sql ? sql.getSQLState() : "-";
                log.warn("Provisioning failed for instance {} ({}, SQLSTATE {})", instance.id(),
                        failure.getClass().getSimpleName(), state);
                status = "Failed";
            }
            metadata.update("UPDATE pgaas_instances SET status = ? WHERE id = ?", status, instance.id());
        });
    }

    private void provision(Instance instance) {
        // Names are checked against [a-z0-9_-] before they are stored (see SAFE_NAME), and quoted here
        // because they contain hyphens; the password uses the base64url alphabet.
        String name = instance.database();
        if (!SAFE_NAME.matcher(name).matches()) throw new IllegalStateException("Unsafe database name");
        String database = '"' + name + '"';
        // A restarted worker can resume after any completed DDL step.
        if (!Boolean.TRUE.equals(admin.queryForObject(
                "SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = ?)", Boolean.class, name))) {
            admin.execute("CREATE ROLE " + database + " LOGIN PASSWORD '" + password(instance) + "'");
        }
        if (!Boolean.TRUE.equals(admin.queryForObject(
                "SELECT EXISTS (SELECT FROM pg_database WHERE datname = ?)", Boolean.class, name))) {
            admin.execute("CREATE DATABASE " + database + " OWNER " + database + " ALLOW_CONNECTIONS false");
        }
        admin.execute("REVOKE ALL ON DATABASE " + database + " FROM PUBLIC");
        // Lets PGaas's read-only login watch the new database on the dashboard.
        if (monitorRole != null) admin.execute("GRANT CONNECT ON DATABASE " + database + " TO \"" + monitorRole + "\"");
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
        return new Instance(rs.getObject("id", UUID.class), rs.getString("name"), rs.getString("app"),
                rs.getString("env"), rs.getString("owner"), rs.getString("database"), rs.getString("status"));
    }
}
