package dev.pgaas.provisioning;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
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
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/instances")
@EnableScheduling
@ConditionalOnProperty(name = "pgaas.provisioning.enabled", havingValue = "true")
class ProvisioningController {
    record CreateRequest(String name) {}

    private final ProvisioningService service;
    private final byte[] authorization;

    ProvisioningController(ProvisioningService service, Environment env) {
        this.service = service;
        String token = ProvisioningService.required(env, "token");
        if (token.length() < 32) throw new IllegalArgumentException("Provisioning token must be at least 32 characters");
        this.authorization = ("Bearer " + token).getBytes(StandardCharsets.UTF_8);
    }

    @GetMapping("/available")
    ResponseEntity<Void> available() {
        return ResponseEntity.noContent().build();
    }

    @PostMapping
    ResponseEntity<ProvisioningService.Instance> create(
            @RequestHeader(name = "Authorization", defaultValue = "") String auth,
            @RequestHeader(name = "Idempotency-Key", defaultValue = "") String key,
            @RequestBody CreateRequest request) {
        authorize(auth);
        String name = request.name();
        if (name == null || !name.matches("[a-z][a-z0-9-]{0,62}") || !key.matches("[A-Za-z0-9_-]{1,128}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid instance name or idempotency key");
        }
        var instance = service.enqueue(name, key);
        if (!instance.name().equals(name)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Idempotency key already used");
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
        if (instance == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        if (!instance.status().equals("Ready")) throw new ResponseStatusException(HttpStatus.CONFLICT);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.details(instance));
    }

    /**
     * API clients send the operator bearer token. Without an Authorization header, a signed-in admin's
     * session is accepted instead (the UI); with one, only the token counts.
     */
    private void authorize(String header) {
        if (header.isEmpty()) {
            Authentication auth = SecurityContextHolder.getContext().getAuthentication();
            boolean admin = auth != null && auth.getAuthorities().stream()
                    .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()));
            if (admin) return;
            throw new ResponseStatusException(auth != null && auth.isAuthenticated()
                    && !(auth instanceof AnonymousAuthenticationToken) ? HttpStatus.FORBIDDEN : HttpStatus.UNAUTHORIZED);
        }
        if (!MessageDigest.isEqual(authorization, header.getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
    }
}
