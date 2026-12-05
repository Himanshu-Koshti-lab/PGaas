package dev.pgaas.registry;

import dev.pgaas.metadata.MetadataDb;
import jakarta.annotation.PostConstruct;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

/**
 * One token per registry entry (app and environment), issued by an admin in the UI and shown once.
 * Only its SHA-256 is stored. The same hash is the key the app uses to check the signature on the
 * credentials PGaas sends it.
 */
@Service
@ConditionalOnProperty(name = "pgaas.provisioning.enabled", havingValue = "true")
public class AppTokenStore {

    public record Grant(String app, String env) {}
    public record Issued(String app, String env, OffsetDateTime createdAt, String createdBy) {}

    private final MetadataDb db;
    private final SecureRandom random = new SecureRandom();

    public AppTokenStore(MetadataDb db) {
        this.db = db;
    }

    @PostConstruct
    void initialize() {
        db.locked(MetadataDb.SCHEMA_LOCK, jdbc -> jdbc.execute("""
                CREATE TABLE IF NOT EXISTS pgaas_app_tokens (
                    app text NOT NULL,
                    env text NOT NULL,
                    token_hash bytea NOT NULL UNIQUE,
                    created_at timestamptz NOT NULL DEFAULT now(),
                    created_by text NOT NULL,
                    PRIMARY KEY (app, env)
                )"""));
    }

    /** A new token for the entry, replacing any earlier one. */
    public String issue(String app, String env, String by) {
        byte[] raw = new byte[32];
        random.nextBytes(raw);
        String token = "pgaas_" + Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        db.jdbc().update("""
                INSERT INTO pgaas_app_tokens (app, env, token_hash, created_by) VALUES (?, ?, ?, ?)
                ON CONFLICT (app, env) DO UPDATE SET token_hash = excluded.token_hash,
                    created_at = now(), created_by = excluded.created_by""", app, env, hash(token), by);
        return token;
    }

    public boolean revoke(String app, String env) {
        return db.jdbc().update("DELETE FROM pgaas_app_tokens WHERE app = ? AND env = ?", app, env) > 0;
    }

    public Optional<Grant> find(String token) {
        if (token == null || token.isBlank()) return Optional.empty();
        return db.jdbc().query("SELECT app, env FROM pgaas_app_tokens WHERE token_hash = ?",
                (rs, i) -> new Grant(rs.getString(1), rs.getString(2)), hash(token)).stream().findFirst();
    }

    /** The signing key for the entry's deliveries: SHA-256 of its token. Empty when none is issued. */
    public Optional<byte[]> signingKey(String app, String env) {
        return db.jdbc().query("SELECT token_hash FROM pgaas_app_tokens WHERE app = ? AND env = ?",
                (rs, i) -> rs.getBytes(1), app, env).stream().findFirst();
    }

    public List<Issued> list() {
        return db.jdbc().query("SELECT app, env, created_at, created_by FROM pgaas_app_tokens",
                (rs, i) -> new Issued(rs.getString(1), rs.getString(2), rs.getObject(3, OffsetDateTime.class),
                        rs.getString(4)));
    }

    public static byte[] hash(String token) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
