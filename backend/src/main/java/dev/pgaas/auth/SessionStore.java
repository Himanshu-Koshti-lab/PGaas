package dev.pgaas.auth;

import dev.pgaas.metadata.MetadataDb;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Optional;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Service;

/**
 * Login sessions in the metadata database, so every replica knows every session. The browser holds a
 * random token; the table holds only its SHA-256, so a leaked table cannot be replayed.
 */
@Service
public class SessionStore {

    public record Principal(String username, UserStore.Role role) {}

    private final MetadataDb db;
    private final SecureRandom random = new SecureRandom();
    private final int idleMinutes;
    private final int maxHours;

    public SessionStore(MetadataDb db, Environment env) {
        this.db = db;
        this.idleMinutes = env.getProperty("pgaas.auth.session-idle-minutes", Integer.class, 60);
        this.maxHours = env.getProperty("pgaas.auth.session-max-hours", Integer.class, 12);
    }

    /** Starts a session and returns the token for the cookie. Also clears out expired sessions. */
    public String create(String username) {
        byte[] raw = new byte[32];
        random.nextBytes(raw);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        db.jdbc().update("DELETE FROM pgaas_sessions WHERE " + expired());
        db.jdbc().update("INSERT INTO pgaas_sessions (token_hash, username) VALUES (?, ?)", hash(token), username);
        return token;
    }

    public Optional<Principal> lookup(String token) {
        byte[] key = hash(token);
        var found = db.jdbc().query("""
                SELECT s.username, u.role, s.last_seen < now() - interval '1 minute' AS stale
                FROM pgaas_sessions s JOIN pgaas_users u USING (username)
                WHERE s.token_hash = ? AND NOT (%s)""".formatted(expired("s.")),
                (rs, i) -> new Object[] {
                        new Principal(rs.getString(1), UserStore.Role.valueOf(rs.getString(2))), rs.getBoolean(3)},
                key);
        if (found.isEmpty()) return Optional.empty();
        // The UI polls every few seconds: move last_seen at most once a minute.
        if ((Boolean) found.getFirst()[1]) {
            db.jdbc().update("UPDATE pgaas_sessions SET last_seen = now() WHERE token_hash = ?", key);
        }
        return Optional.of((Principal) found.getFirst()[0]);
    }

    public void delete(String token) {
        db.jdbc().update("DELETE FROM pgaas_sessions WHERE token_hash = ?", hash(token));
    }

    /** Signs a user out everywhere except the given session (null: everywhere). */
    public void deleteOthers(String username, String keepToken) {
        db.jdbc().update("DELETE FROM pgaas_sessions WHERE username = ? AND token_hash <> ?",
                username, keepToken == null ? new byte[0] : hash(keepToken));
    }

    private String expired() {
        return expired("");
    }

    private String expired(String alias) {
        return "%slast_seen < now() - interval '%d minutes' OR %screated_at < now() - interval '%d hours'"
                .formatted(alias, idleMinutes, alias, maxHours);
    }

    static byte[] hash(String token) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
