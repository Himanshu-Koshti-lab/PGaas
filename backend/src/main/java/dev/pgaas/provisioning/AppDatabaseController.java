package dev.pgaas.provisioning;

import dev.pgaas.registry.AppTokenStore;
import dev.pgaas.registry.RegistryService;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * The API registry apps call with their token. The answer never holds credentials: they are POSTed to
 * the url of the app's registry entry (see CredentialDelivery).
 *
 * <pre>
 * POST /api/v1/databases/{app}/{env}   get or create &lt;app&gt;-&lt;env&gt;-host-request-db and (re)send its credentials
 * GET  /api/v1/databases/{app}/{env}   where that stands
 * </pre>
 */
@RestController
@RequestMapping("/api/v1/databases/{app}/{env}")
@ConditionalOnProperty(name = "pgaas.provisioning.enabled", havingValue = "true")
class AppDatabaseController {

    private final ProvisioningService provisioning;
    private final RegistryService registry;
    private final AppTokenStore tokens;

    AppDatabaseController(ProvisioningService provisioning, RegistryService registry, AppTokenStore tokens) {
        this.provisioning = provisioning;
        this.registry = registry;
        this.tokens = tokens;
    }

    @PostMapping
    ResponseEntity<Map<String, Object>> request(@PathVariable String app, @PathVariable String env,
            @RequestHeader(name = "Authorization", defaultValue = "") String auth) {
        var entry = check(app, env, auth);
        var instance = provisioning.enqueueForRegistry(app, env);
        return ResponseEntity.accepted().body(answer(instance, "Pending", entry));
    }

    @GetMapping
    Map<String, Object> status(@PathVariable String app, @PathVariable String env,
            @RequestHeader(name = "Authorization", defaultValue = "") String auth) {
        var entry = check(app, env, auth);
        var state = provisioning.registryStates().stream()
                .filter(s -> app.equals(s.instance().app()) && env.equals(s.instance().env())).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Not requested yet: POST to this address"));
        var answer = answer(state.instance(), state.deliveryStatus(), entry);
        if (state.deliveryError() != null) answer.put("deliveryError", state.deliveryError());
        return answer;
    }

    /** The token must be this entry's, and the entry must (still) be in the registry. */
    private RegistryService.Entry check(String app, String env, String auth) {
        String token = auth.startsWith("Bearer ") ? auth.substring("Bearer ".length()) : "";
        var grant = tokens.find(token).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED,
                "Send the app token an admin issued for this entry: Authorization: Bearer <token>"));
        if (!grant.app().equals(app) || !grant.env().equals(env)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "This token is for " + grant.app() + "/" + grant.env());
        }
        if (!registry.loaded()) throw notReadYet();
        return registry.find(app, env).orElseThrow(() -> new ResponseStatusException(HttpStatus.FORBIDDEN,
                app + "/" + env + " is not in registry/databases.json"));
    }

    /** Just after a start, before the registry was read: ask again soon, rather than a 403 that looks final. */
    private static ResponseStatusException notReadYet() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                "PGaas has not read registry/databases.json yet; try again shortly") {
            @Override
            public HttpHeaders getHeaders() {
                var headers = new HttpHeaders();
                headers.set(HttpHeaders.RETRY_AFTER, "10");
                return headers;
            }
        };
    }

    private static Map<String, Object> answer(ProvisioningService.Instance instance, String delivery,
                                              RegistryService.Entry entry) {
        var body = new LinkedHashMap<String, Object>();
        body.put("app", instance.app());
        body.put("env", instance.env());
        body.put("database", instance.database());
        body.put("status", instance.status());
        body.put("delivery", delivery);
        body.put("sendsTo", entry.deliveryUrl());
        return body;
    }
}
