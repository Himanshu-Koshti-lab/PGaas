package dev.pgaas.provisioning;

import dev.pgaas.registry.AppTokenStore;
import dev.pgaas.registry.RegistryService;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** The Registry screen (admins): the entries, their databases and deliveries, and app tokens. */
@RestController
@RequestMapping("/api/registry")
@ConditionalOnProperty(name = "pgaas.provisioning.enabled", havingValue = "true")
class RegistryController {

    private final ProvisioningService provisioning;
    private final RegistryService registry;
    private final AppTokenStore tokens;

    RegistryController(ProvisioningService provisioning, RegistryService registry, AppTokenStore tokens) {
        this.provisioning = provisioning;
        this.registry = registry;
        this.tokens = tokens;
    }

    @GetMapping
    Map<String, Object> view() {
        return view(registry.snapshot());
    }

    /** Reads the registry now instead of waiting for the next poll (this replica only). */
    @PostMapping("/sync")
    Map<String, Object> sync() {
        return view(registry.reload());
    }

    /** Issues (or replaces) the entry's token. The answer is the only time it is shown. */
    @PostMapping("/{app}/{env}/token")
    ResponseEntity<Map<String, String>> issue(@PathVariable String app, @PathVariable String env, Authentication auth) {
        inRegistry(app, env);
        String token = tokens.issue(app, env, auth.getName());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("token", token));
    }

    @DeleteMapping("/{app}/{env}/token")
    ResponseEntity<Void> revoke(@PathVariable String app, @PathVariable String env) {
        if (!tokens.revoke(app, env)) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No token issued");
        return ResponseEntity.noContent().build();
    }

    /** Sends the credentials to the app's url again (e.g. after it lost them or was down). */
    @PostMapping("/{app}/{env}/resend")
    ResponseEntity<Void> resend(@PathVariable String app, @PathVariable String env) {
        inRegistry(app, env);
        boolean requested = provisioning.registryStates().stream()
                .anyMatch(s -> app.equals(s.instance().app()) && env.equals(s.instance().env()));
        if (!requested) throw new ResponseStatusException(HttpStatus.CONFLICT, "The app has not asked for its database yet");
        provisioning.enqueueForRegistry(app, env);
        return ResponseEntity.accepted().build();
    }

    private void inRegistry(String app, String env) {
        if (registry.find(app, env).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, app + "/" + env + " is not in the registry");
        }
    }

    private Map<String, Object> view(RegistryService.Snapshot snapshot) {
        var states = provisioning.registryStates().stream().collect(Collectors.toMap(
                s -> s.instance().app() + "/" + s.instance().env(), s -> s));
        var issued = tokens.list().stream().collect(Collectors.toMap(t -> t.app() + "/" + t.env(), t -> t));
        List<Map<String, Object>> rows = new ArrayList<>();
        for (var e : snapshot.entries()) {
            String k = e.app() + "/" + e.env();
            var row = new LinkedHashMap<String, Object>();
            row.put("app", e.app());
            row.put("env", e.env());
            row.put("url", e.url());
            row.put("sendsTo", e.deliveryUrl());
            row.put("database", e.app() + "-" + e.env() + "-" + RegistryService.OWNER + "-db");
            var state = states.get(k);
            row.put("status", state == null ? null : state.instance().status());
            row.put("delivery", state == null ? null : state.deliveryStatus());
            row.put("deliveryAttempts", state == null ? 0 : state.deliveryAttempts());
            row.put("deliveryError", state == null ? null : state.deliveryError());
            row.put("deliveredAt", state == null ? null : state.deliveredAt());
            var token = issued.get(k);
            row.put("tokenIssuedAt", token == null ? null : token.createdAt());
            row.put("tokenIssuedBy", token == null ? null : token.createdBy());
            rows.add(row);
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("source", snapshot.source());
        body.put("loadedAt", snapshot.loadedAt());
        body.put("checkedAt", snapshot.checkedAt());
        body.put("error", snapshot.error());
        body.put("fromCopy", snapshot.fromCopy());
        body.put("problems", snapshot.problems());
        body.put("serves", registry.serves());
        body.put("entries", rows);
        return body;
    }
}
