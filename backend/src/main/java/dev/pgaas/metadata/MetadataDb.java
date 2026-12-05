package dev.pgaas.metadata;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.util.function.Consumer;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * PGaas's own writable database: users, sessions and provisioning jobs. Separate from the read-only
 * monitoring pools. Deliberately not a DataSource or JdbcTemplate bean, so Spring Boot keeps
 * auto-configuring the monitoring datasource from spring.datasource.
 */
@Component
public class MetadataDb implements DisposableBean {

    /** Advisory lock for creating and upgrading tables when replicas start together ("pgaas" + 2). */
    public static final long SCHEMA_LOCK = 0x7067616173L + 2;

    private final HikariDataSource dataSource;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;

    public MetadataDb(Environment env) {
        HikariConfig cfg = new HikariConfig();
        cfg.setPoolName("pgaas-metadata");
        cfg.setJdbcUrl(required(env, "url"));
        cfg.setUsername(required(env, "username"));
        cfg.setPassword(required(env, "password"));
        cfg.setMaximumPoolSize(env.getProperty("pgaas.metadata.pool-max", Integer.class, 4));
        cfg.setMinimumIdle(1);
        cfg.setConnectionTimeout(5000);
        // Same application name as the monitoring pool, so PGaas's own connections stay out of Sessions.
        cfg.addDataSourceProperty("ApplicationName", "pgaas");
        dataSource = new HikariDataSource(cfg);
        jdbc = new JdbcTemplate(dataSource);
        transaction = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
    }

    private static String required(Environment env, String setting) {
        String value = env.getProperty("pgaas.metadata." + setting, "");
        if (value.isBlank()) {
            throw new IllegalStateException("Missing setting pgaas.metadata." + setting
                    + " (PGAAS_METADATA_" + setting.toUpperCase().replace("USERNAME", "USER") + ")");
        }
        return value;
    }

    public JdbcTemplate jdbc() {
        return jdbc;
    }

    public TransactionTemplate transaction() {
        return transaction;
    }

    /**
     * Runs in one transaction holding a cluster-wide advisory lock, so replicas starting together or
     * admins editing users at once take turns.
     */
    public void locked(long lock, Consumer<JdbcTemplate> work) {
        transaction.executeWithoutResult(status -> {
            jdbc.queryForObject("SELECT pg_advisory_xact_lock(?)", Object.class, lock);
            work.accept(jdbc);
        });
    }

    @Override
    public void destroy() {
        dataSource.close();
    }
}
