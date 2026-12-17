package dev.pgaas.auth;

import dev.pgaas.metadata.MetadataDb;
import jakarta.annotation.PostConstruct;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** PGaas logins, kept in the metadata database with bcrypt password hashes. */
@Service
public class UserStore implements UserDetailsService {
    private static final Logger log = LoggerFactory.getLogger(UserStore.class);

    /** Advisory lock id for schema setup and user changes ("pgaas" + 1). */
    static final long LOCK = 0x7067616173L + 1;
    static final int MAX_FAILURES = 5;
    static final String LOCK_MINUTES = "15";

    private static final Pattern USERNAME = Pattern.compile("[a-z][a-z0-9._-]{2,31}");

    public enum Role { viewer, admin }

    /** {@code heimdall}: signs in with Heimdall, has no password, and gets its role from the Heimdall lists. */
    public record User(String username, Role role, OffsetDateTime createdAt, boolean locked, boolean heimdall) {}

    private final MetadataDb db;
    private final Environment env;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder(12);
    // Compared against when the user does not exist, so a wrong username takes as long as a wrong password.
    private final String dummyHash = encoder.encode("pgaas-no-such-user");

    public UserStore(MetadataDb db, Environment env) {
        this.db = db;
        this.env = env;
    }

    @PostConstruct
    void initialize() {
        db.locked(LOCK, jdbc -> {
            jdbc.execute("""
                    CREATE TABLE IF NOT EXISTS pgaas_users (
                        username text PRIMARY KEY,
                        password_hash text NOT NULL,
                        role text NOT NULL CHECK (role IN ('viewer', 'admin')),
                        failed_logins int NOT NULL DEFAULT 0,
                        locked_until timestamptz,
                        created_at timestamptz NOT NULL DEFAULT now()
                    )""");
            jdbc.execute("""
                    CREATE TABLE IF NOT EXISTS pgaas_sessions (
                        token_hash bytea PRIMARY KEY,
                        username text NOT NULL REFERENCES pgaas_users ON DELETE CASCADE,
                        created_at timestamptz NOT NULL DEFAULT now(),
                        last_seen timestamptz NOT NULL DEFAULT now()
                    )""");
            jdbc.execute("CREATE INDEX IF NOT EXISTS pgaas_sessions_username ON pgaas_sessions (username)");
            // Sign in with Heimdall: a login for a Heimdall account (its id here) has no password; its
            // password_hash is '!', which no bcrypt check matches.
            jdbc.execute("ALTER TABLE pgaas_users ADD COLUMN IF NOT EXISTS heimdall_sub text UNIQUE");
            Integer users = jdbc.queryForObject("SELECT count(*) FROM pgaas_users", Integer.class);
            if (users != null && users > 0) return;
            String username = env.getProperty("pgaas.auth.admin-username", "admin");
            String password = env.getProperty("pgaas.auth.admin-password", "");
            if (password.isBlank()) {
                throw new IllegalStateException(
                        "No PGaas users yet: set PGAAS_ADMIN_PASSWORD (and optionally PGAAS_ADMIN_USERNAME) to create the first admin");
            }
            checkUsername(username);
            checkPassword(password);
            jdbc.update("INSERT INTO pgaas_users (username, password_hash, role) VALUES (?, ?, 'admin')",
                    username, encoder.encode(password));
            log.info("Created the first PGaas admin '{}' from PGAAS_ADMIN_PASSWORD", username);
        });
    }

    /** The user when the password matches and the account is not locked; counts failures otherwise. */
    public Optional<User> verify(String username, String password) {
        if (username == null || password == null || !USERNAME.matcher(username).matches() || !fits(password)) {
            encoder.matches("x", dummyHash);
            return Optional.empty();
        }
        var rows = db.jdbc().query("""
                SELECT password_hash, role, created_at, coalesce(locked_until > now(), false) AS locked,
                       heimdall_sub IS NOT NULL AS heimdall
                FROM pgaas_users WHERE username = ?""",
                (rs, i) -> new Object[] {rs.getString(1), new User(username, Role.valueOf(rs.getString(2)),
                        rs.getObject(3, OffsetDateTime.class), rs.getBoolean(4), rs.getBoolean(5))}, username);
        // A Heimdall login has no password: not found, and not a failure to count.
        if (rows.isEmpty() || ((User) rows.getFirst()[1]).heimdall()) {
            encoder.matches(password, dummyHash);
            return Optional.empty();
        }
        String hash = (String) rows.getFirst()[0];
        User user = (User) rows.getFirst()[1];
        boolean ok = encoder.matches(password, hash);
        if (user.locked()) return Optional.empty();
        if (!ok) {
            // The fifth failure in a row locks the account for a while and starts the count again.
            db.jdbc().update("""
                    UPDATE pgaas_users SET
                        failed_logins = CASE WHEN failed_logins + 1 >= %d THEN 0 ELSE failed_logins + 1 END,
                        locked_until = CASE WHEN failed_logins + 1 >= %d THEN now() + interval '%s minutes' ELSE locked_until END
                    WHERE username = ?""".formatted(MAX_FAILURES, MAX_FAILURES, LOCK_MINUTES), username);
            return Optional.empty();
        }
        db.jdbc().update("UPDATE pgaas_users SET failed_logins = 0, locked_until = NULL WHERE username = ?", username);
        return Optional.of(user);
    }

    /** Whether the password is this user's, without counting a failure or touching a lock. For dev quick-login. */
    public boolean matches(String username, String password) {
        if (username == null || password == null || password.isEmpty() || !fits(password)) return false;
        var hashes = db.jdbc().queryForList(
                "SELECT password_hash FROM pgaas_users WHERE username = ? AND heimdall_sub IS NULL", String.class, username);
        return !hashes.isEmpty() && encoder.matches(password, hashes.getFirst());
    }

    public boolean isHeimdall(String username) {
        return Boolean.TRUE.equals(db.jdbc().query(
                "SELECT heimdall_sub IS NOT NULL FROM pgaas_users WHERE username = ?",
                rs -> rs.next() && rs.getBoolean(1), username));
    }

    /**
     * The login of a Heimdall account that is on the admin or viewer list, with that role (set again at every
     * sign-in, so a change of list takes effect at the next one). Created at its first sign-in, named after its email
     * (else its Heimdall username, else its id). Refused (409) when a password login already has that name.
     */
    public String heimdallSignIn(String sub, String email, String preferredUsername, Role role) {
        String[] name = new String[1];
        db.locked(LOCK, jdbc -> {
            var existing = jdbc.queryForList("SELECT username FROM pgaas_users WHERE heimdall_sub = ?", String.class, sub);
            if (!existing.isEmpty()) {
                jdbc.update("UPDATE pgaas_users SET role = ?, failed_logins = 0, locked_until = NULL WHERE heimdall_sub = ?",
                        role.name(), sub);
                name[0] = existing.getFirst();
                return;
            }
            String wanted = (email != null && !email.isBlank() ? email
                    : preferredUsername != null && !preferredUsername.isBlank() ? preferredUsername : sub)
                    .trim().toLowerCase(java.util.Locale.ROOT);
            int added = jdbc.update("""
                    INSERT INTO pgaas_users (username, password_hash, role, heimdall_sub) VALUES (?, '!', ?, ?)
                    ON CONFLICT (username) DO NOTHING""", wanted, role.name(), sub);
            if (added == 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "A password login named " + wanted + " already exists");
            }
            name[0] = wanted;
        });
        return name[0];
    }

    /** A Heimdall account that is no longer on the lists: its login and sessions go, if it had one. */
    public void forgetHeimdall(String sub) {
        db.jdbc().update("DELETE FROM pgaas_users WHERE heimdall_sub = ?", sub); // sessions cascade
    }

    public List<User> list() {
        return db.jdbc().query("""
                SELECT username, role, created_at, coalesce(locked_until > now(), false) AS locked,
                       heimdall_sub IS NOT NULL AS heimdall
                FROM pgaas_users ORDER BY username""",
                (rs, i) -> new User(rs.getString(1), Role.valueOf(rs.getString(2)),
                        rs.getObject(3, OffsetDateTime.class), rs.getBoolean(4), rs.getBoolean(5)));
    }

    public void create(String username, String password, Role role) {
        checkUsername(username);
        checkPassword(password);
        if (role == null) throw bad("Role must be viewer or admin");
        int added = db.jdbc().update("""
                INSERT INTO pgaas_users (username, password_hash, role) VALUES (?, ?, ?)
                ON CONFLICT (username) DO NOTHING""", username, encoder.encode(password), role.name());
        if (added == 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "User already exists");
    }

    /** Sets a new password, unlocks the account and signs the user out everywhere. */
    public void setPassword(String username, String password) {
        checkPassword(password);
        if (isHeimdall(username)) throw bad(username + " signs in with Heimdall: the password is set there");
        db.locked(LOCK, jdbc -> {
            int changed = jdbc.update("""
                    UPDATE pgaas_users SET password_hash = ?, failed_logins = 0, locked_until = NULL
                    WHERE username = ?""", encoder.encode(password), username);
            if (changed == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No such user");
            jdbc.update("DELETE FROM pgaas_sessions WHERE username = ?", username);
        });
    }

    public void setRole(String username, Role role) {
        if (role == null) throw bad("Role must be viewer or admin");
        if (isHeimdall(username)) {
            throw bad(username + " signs in with Heimdall: its role comes from PGAAS_HEIMDALL_ADMINS / PGAAS_HEIMDALL_VIEWERS");
        }
        db.locked(LOCK, jdbc -> {
            if (role == Role.viewer) keepAnAdmin(jdbc, username);
            int changed = jdbc.update("UPDATE pgaas_users SET role = ? WHERE username = ?", role.name(), username);
            if (changed == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No such user");
        });
    }

    public void delete(String username) {
        db.locked(LOCK, jdbc -> {
            keepAnAdmin(jdbc, username);
            int deleted = jdbc.update("DELETE FROM pgaas_users WHERE username = ?", username);
            if (deleted == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No such user");
        });
    }

    private static void keepAnAdmin(org.springframework.jdbc.core.JdbcTemplate jdbc, String leaving) {
        Integer others = jdbc.queryForObject(
                "SELECT count(*) FROM pgaas_users WHERE role = 'admin' AND username <> ?", Integer.class, leaving);
        if (others == null || others == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "PGaas needs at least one admin");
        }
    }

    static void checkUsername(String username) {
        if (username == null || !USERNAME.matcher(username).matches()) {
            throw bad("Username: 3-32 characters, lowercase letters, digits, '.', '_' or '-', starting with a letter");
        }
    }

    static void checkPassword(String password) {
        if (password == null || password.length() < 12 || !fits(password)) {
            throw bad("Password: at least 12 characters and at most 72 bytes");
        }
    }

    // bcrypt reads only the first 72 bytes.
    private static boolean fits(String password) {
        return password.getBytes(StandardCharsets.UTF_8).length <= 72;
    }

    private static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    /** Present only so Spring Boot does not create its default in-memory user; logins go through verify(). */
    @Override
    public UserDetails loadUserByUsername(String username) {
        throw new UsernameNotFoundException("Use /api/auth/login");
    }
}
