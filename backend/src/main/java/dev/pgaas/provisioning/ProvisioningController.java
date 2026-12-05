package dev.pgaas.provisioning;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.env.Environment;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Managed databases. Two kinds of caller, both seeing every database:
 * <ul>
 * <li>a signed-in admin (the UI): creates "&lt;app&gt;-&lt;env&gt;-&lt;admin&gt;-db". Viewers get 403: their
 * apps get databases through the registry instead;</li>
 * <li>an API client with the operator bearer token, which may still create by name as in 0.7.0.</li>
 * </ul>
 */
@RestController
@RequestMapping("/api/instances")
@EnableScheduling
@ConditionalOnProperty(name = "pgaas.provisioning.enabled", havingValue = "true")
class ProvisioningController {
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(ProvisioningController.class);
    record CreateRequest(String name, String app, String env) {}

    /** Who is asking: the operator token (owner null), or a signed-in admin. */
    private record Caller(String owner) {}

    private static final String APP = "[a-z][a-z0-9]*(-[a-z0-9]+)*";

    private final ProvisioningService service;
    private final byte[] authorization;

    ProvisioningController(ProvisioningService service, Environment env) {
        this.service = service;
        String token = ProvisioningService.required(env, "token");
        if (token.length() < 32) throw new IllegalArgumentException("Provisioning token must be at least 32 characters");
        this.authorization = ("Bearer " + token).getBytes(StandardCharsets.UTF_8);
    }

    /** Tells the UI that provisioning is on for this admin, and which environments it offers. */
    @GetMapping("/available")
    Map<String, Object> available(@RequestHeader(name = "Authorization", defaultValue = "") String auth) {
        authorize(auth);
        return Map.of("environments", service.environments());
    }

    @PostMapping
    ResponseEntity<ProvisioningService.Instance> create(
            @RequestHeader(name = "Authorization", defaultValue = "") String auth,
            @RequestHeader(name = "Idempotency-Key", defaultValue = "") String key,
            @RequestBody CreateRequest request) {
        Caller caller = authorize(auth);
        if (!key.matches("[A-Za-z0-9_-]{1,128}")) throw bad("Invalid idempotency key");
        ProvisioningService.Instance instance;
        if (request.app() != null || request.env() != null || caller.owner() != null) {
            String app = request.app();
            String env = request.env();
            if (app == null || !app.matches(APP) || app.length() > 30) {
                throw bad("App name: lowercase letters and digits, words joined by '-', up to 30 characters");
            }
            if (env == null || !service.environments().contains(env)) {
                throw bad("Environment must be one of " + String.join(", ", service.environments()));
            }
            String owner = caller.owner() != null ? caller.owner() : "operator";
            String database = ProvisioningService.databaseName(app, env, owner);
            if (!ProvisioningService.SAFE_NAME.matcher(database).matches()) {
                throw bad("Database name " + database + " is longer than 63 characters; use a shorter app name");
            }
            instance = service.enqueue(app, env, owner, key);
            if (!instance.database().equals(database)) throw conflict();
            // "a.b" and "a-b" make the same name; the first one keeps it.
            if (!owner.equals(instance.owner())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, database + " belongs to another user");
            }
        } else {
            String name = request.name();
            if (name == null || !name.matches("[a-z][a-z0-9-]{0,62}")) throw bad("Invalid instance name");
            instance = service.enqueue(name, key);
            if (!instance.name().equals(name)) throw conflict();
        }
        return ResponseEntity.accepted().body(instance);
    }

    @GetMapping
    List<ProvisioningService.Instance> list(@RequestHeader(name = "Authorization", defaultValue = "") String auth) {
        authorize(auth);
        return service.list();
    }

    @GetMapping("/{id}/connection")
    ResponseEntity<ProvisioningService.ConnectionDetails> connection(
            @RequestHeader(name = "Authorization", defaultValue = "") String auth, @PathVariable UUID id) {
        authorize(auth);
        var instance = service.find(id);
        if (instance == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No such database");
        if (!instance.status().equals("Ready")) throw new ResponseStatusException(HttpStatus.CONFLICT, "Not ready yet");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.details(instance));
    }

    /** Drops the database and its login. ?confirm= must repeat the database name. */
    @DeleteMapping("/{id}")
    ResponseEntity<Void> delete(@RequestHeader(name = "Authorization", defaultValue = "") String auth,
            @PathVariable UUID id, @RequestParam(defaultValue = "") String confirm) {
        Caller caller = authorize(auth);
        var instance = confirmed(id, confirm);
        run(() -> service.delete(instance));
        log.info("Deleted database {} ({})", instance.database(), who(caller));
        return ResponseEntity.noContent().build();
    }

    /** Drops everything in the database but keeps it and its login. ?confirm= must repeat the database name. */
    @PostMapping("/{id}/wipe")
    ResponseEntity<Void> wipe(@RequestHeader(name = "Authorization", defaultValue = "") String auth,
            @PathVariable UUID id, @RequestParam(defaultValue = "") String confirm) {
        Caller caller = authorize(auth);
        var instance = confirmed(id, confirm);
        run(() -> service.wipe(instance));
        log.info("Wiped database {} ({})", instance.database(), who(caller));
        return ResponseEntity.noContent().build();
    }

    private ProvisioningService.Instance confirmed(UUID id, String confirm) {
        var instance = service.find(id);
        if (instance == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No such database");
        if (!instance.database().equals(confirm)) {
            throw bad("To confirm, repeat the database name: ?confirm=" + instance.database());
        }
        return instance;
    }

    private static void run(Runnable action) {
        try {
            action.run();
        } catch (IllegalStateException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, e.getMessage());
        }
    }

    private static String who(Caller caller) {
        return caller.owner() == null ? "operator token" : "by " + caller.owner();
    }

    /**
     * API clients send the operator bearer token. Without an Authorization header a signed-in admin's
     * session counts instead (the UI); with one, only the token counts.
     */
    private Caller authorize(String header) {
        if (header.isEmpty()) {
            Authentication auth = SecurityContextHolder.getContext().getAuthentication();
            if (auth == null || !auth.isAuthenticated() || auth instanceof AnonymousAuthenticationToken) {
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
            }
            boolean admin = auth.getAuthorities().stream().anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()));
            if (!admin) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only admins create databases here");
            return new Caller(auth.getName());
        }
        if (!MessageDigest.isEqual(authorization, header.getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        return new Caller(null);
    }

    private static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "Idempotency key already used for another database");
    }
}
