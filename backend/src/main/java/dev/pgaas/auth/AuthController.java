package dev.pgaas.auth;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.env.Environment;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Login, logout and the signed-in user (/api/auth), and user management for admins (/api/users). */
@RestController
class AuthController {
    private static final Logger log = LoggerFactory.getLogger(AuthController.class);

    // Passwords arrive only as ciphertext from /api/auth/challenge (see LoginCrypto). The plain-text field
    // names are kept so a client still sending them gets a clear 400 instead of a confusing failure.
    record Credentials(String username, String credential, String password) {}
    /** {@code provider}: password, or heimdall (no password to change here). */
    record Me(String username, UserStore.Role role, String provider) {}
    /** What the login page offers besides the password form. */
    record Options(boolean heimdall) {}
    record PasswordChange(String current, String next, String currentPassword, String newPassword) {}
    record NewUser(String username, String credential, UserStore.Role role, String password) {}
    record NewPassword(String credential, String password) {}
    record NewRole(UserStore.Role role) {}
    record DevAccount(String username, UserStore.Role role, String password) {}

    private final UserStore users;
    private final SessionStore sessions;
    private final LoginCrypto crypto;
    private final boolean secureCookie;
    private final Duration cookieAge;
    private final boolean devQuickLogin;
    private final String seedUsername;
    private final String seedPassword;
    private final HeimdallProperties heimdall;

    AuthController(UserStore users, SessionStore sessions, LoginCrypto crypto, Environment env,
            HeimdallProperties heimdall) {
        this.heimdall = heimdall;
        this.users = users;
        this.sessions = sessions;
        this.crypto = crypto;
        this.secureCookie = env.getProperty("pgaas.auth.secure-cookie", Boolean.class, false);
        this.cookieAge = Duration.ofHours(env.getProperty("pgaas.auth.session-max-hours", Integer.class, 12));
        this.devQuickLogin = env.getProperty("pgaas.auth.dev-quick-login", Boolean.class, false);
        this.seedUsername = env.getProperty("pgaas.auth.admin-username", "admin");
        this.seedPassword = env.getProperty("pgaas.auth.admin-password", "");
        if (devQuickLogin) {
            log.warn("PGAAS_DEV_QUICK_LOGIN is on: the login page shows the first admin's password. Development only!");
        }
    }

    /**
     * Development only (PGAAS_DEV_QUICK_LOGIN=true): the first admin and its password, for one-tap sign-in on the
     * login page, but only while PGAAS_ADMIN_PASSWORD still is that login's password. 404 when off.
     */
    @GetMapping("/api/auth/dev-accounts")
    ResponseEntity<List<DevAccount>> devAccounts() {
        if (!devQuickLogin) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        var account = users.list().stream()
                .filter(u -> u.username().equals(seedUsername) && users.matches(u.username(), seedPassword))
                .map(u -> new DevAccount(u.username(), u.role(), seedPassword))
                .toList();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(account);
    }

    @GetMapping("/api/auth/options")
    ResponseEntity<Options> options() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Options(heimdall.enabled()));
    }

    /** Sets the XSRF-TOKEN cookie the UI echoes back in X-XSRF-TOKEN on every change. */
    @GetMapping("/api/auth/csrf")
    ResponseEntity<Void> csrf(CsrfToken token) {
        token.getToken();
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    /** RSA public key + single-use nonce; the browser encrypts nonce + "\n" + password with them. */
    @GetMapping("/api/auth/challenge")
    ResponseEntity<LoginCrypto.Challenge> challenge() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(crypto.challenge());
    }

    @PostMapping("/api/auth/login")
    ResponseEntity<Me> login(@RequestBody Credentials credentials, HttpServletRequest request) {
        refusePlainText(credentials.password());
        String password = crypto.open(credentials.credential()).getFirst();
        var user = users.verify(credentials.username(), password)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED,
                        "Wrong username or password, or the account is locked for a while after too many tries"));
        String token = sessions.create(user.username());
        return ResponseEntity.ok().header(HttpHeaders.SET_COOKIE, cookie(token, cookieAge, request).toString())
                .cacheControl(CacheControl.noStore()).body(new Me(user.username(), user.role(), "password"));
    }

    @PostMapping("/api/auth/logout")
    ResponseEntity<Void> logout(HttpServletRequest request) {
        String token = SessionAuthenticationFilter.token(request);
        if (token != null) sessions.delete(token);
        return ResponseEntity.noContent()
                .header(HttpHeaders.SET_COOKIE, cookie("", Duration.ZERO, request).toString()).build();
    }

    @GetMapping("/api/auth/me")
    ResponseEntity<Me> me(Authentication auth) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Me(auth.getName(), role(auth),
                users.isHeimdall(auth.getName()) ? "heimdall" : "password"));
    }

    /** Changes your own password and signs you out on every other device. */
    @PostMapping("/api/auth/password")
    ResponseEntity<Void> changePassword(@RequestBody PasswordChange change, Authentication auth,
            HttpServletRequest request) {
        refusePlainText(change.currentPassword(), change.newPassword());
        if (users.isHeimdall(auth.getName())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Your password is managed by Heimdall: change it there");
        }
        var passwords = crypto.open(change.current(), change.next());
        if (users.verify(auth.getName(), passwords.get(0)).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Current password is wrong");
        }
        String keep = SessionAuthenticationFilter.token(request);
        users.setPassword(auth.getName(), passwords.get(1));
        // setPassword signed the user out everywhere; this session asked for the change, so start a new one.
        String token = keep == null ? null : sessions.create(auth.getName());
        var response = ResponseEntity.noContent();
        if (token != null) response.header(HttpHeaders.SET_COOKIE, cookie(token, cookieAge, request).toString());
        return response.build();
    }

    @GetMapping("/api/users")
    List<UserStore.User> list() {
        return users.list();
    }

    @PostMapping("/api/users")
    ResponseEntity<Void> create(@RequestBody NewUser user) {
        refusePlainText(user.password());
        users.create(user.username(), crypto.open(user.credential()).getFirst(), user.role());
        return ResponseEntity.status(HttpStatus.CREATED).build();
    }

    @PutMapping("/api/users/{username}/password")
    ResponseEntity<Void> resetPassword(@PathVariable String username, @RequestBody NewPassword body) {
        refusePlainText(body.password());
        users.setPassword(username, crypto.open(body.credential()).getFirst());
        return ResponseEntity.noContent().build();
    }

    @PutMapping("/api/users/{username}/role")
    ResponseEntity<Void> setRole(@PathVariable String username, @RequestBody NewRole body) {
        users.setRole(username, body.role());
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/api/users/{username}")
    ResponseEntity<Void> delete(@PathVariable String username, Authentication auth) {
        if (username.equals(auth.getName())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "You cannot delete your own login");
        }
        users.delete(username);
        return ResponseEntity.noContent().build();
    }

    private static void refusePlainText(String... fields) {
        for (String field : fields) {
            if (field != null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "plaintext_password: send passwords encrypted with /api/auth/challenge, never in plain text");
            }
        }
    }

    private static UserStore.Role role(Authentication auth) {
        boolean admin = auth.getAuthorities().stream().anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()));
        return admin ? UserStore.Role.admin : UserStore.Role.viewer;
    }

    private ResponseCookie cookie(String value, Duration age, HttpServletRequest request) {
        return ResponseCookie.from(SessionAuthenticationFilter.COOKIE, value)
                .httpOnly(true)
                .secure(secureCookie || request.isSecure())
                .sameSite("Strict")
                .path("/")
                .maxAge(age)
                .build();
    }
}
