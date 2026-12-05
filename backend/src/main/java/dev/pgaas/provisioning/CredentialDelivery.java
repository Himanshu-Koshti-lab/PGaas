package dev.pgaas.provisioning;

import dev.pgaas.registry.AppTokenStore;
import dev.pgaas.registry.RegistryService;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.env.Environment;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

/**
 * Sends a registry app its database credentials: POST {url}/pgaas/credentials, where url always comes
 * from the app's entry in the registry at the time of sending, never from the request. The body is
 * signed with HMAC-SHA256 (header X-PGaas-Signature: sha256=&lt;hex&gt;) over "&lt;X-PGaas-Timestamp&gt;.&lt;body&gt;",
 * keyed with the SHA-256 of the app's token, so the app can tell the message comes from PGaas.
 * Redirects are not followed. Any 2xx counts as delivered; anything else is retried with backoff.
 */
@Service
@ConditionalOnProperty(name = "pgaas.provisioning.enabled", havingValue = "true")
class CredentialDelivery {
    private static final Logger log = LoggerFactory.getLogger(CredentialDelivery.class);

    private final ProvisioningService provisioning;
    private final RegistryService registry;
    private final AppTokenStore tokens;
    private final JsonMapper json;
    private final int maxAttempts;
    private final int retrySeconds;
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER).build();

    CredentialDelivery(ProvisioningService provisioning, RegistryService registry, AppTokenStore tokens,
                       JsonMapper json, Environment env) {
        this.provisioning = provisioning;
        this.registry = registry;
        this.tokens = tokens;
        this.json = json;
        this.maxAttempts = env.getProperty("pgaas.registry.delivery-attempts", Integer.class, 10);
        this.retrySeconds = env.getProperty("pgaas.registry.retry-seconds", Integer.class, 10);
    }

    @Scheduled(fixedDelay = 2000)
    void deliverDue() {
        // Before the registry was read, every entry would look removed and its delivery would fail for good.
        if (!registry.loaded()) return;
        provisioning.deliverNext(this::deliver, maxAttempts, retrySeconds);
    }

    private ProvisioningService.DeliveryOutcome deliver(ProvisioningService.Instance instance) {
        var entry = registry.find(instance.app(), instance.env());
        if (entry.isEmpty()) {
            return new ProvisioningService.DeliveryOutcome(null, "no longer in the registry", true);
        }
        var key = tokens.signingKey(instance.app(), instance.env());
        if (key.isEmpty()) return new ProvisioningService.DeliveryOutcome(null, "token revoked", true);
        String url = entry.get().deliveryUrl();
        var details = provisioning.details(instance);
        var body = new LinkedHashMap<String, Object>();
        body.put("app", instance.app());
        body.put("env", instance.env());
        body.put("database", details.database());
        body.put("username", details.username());
        body.put("password", details.password());
        body.put("endpoint", details.endpoint());
        body.put("jdbcUrl", "jdbc:postgresql://" + details.endpoint() + "/" + details.database());
        String payload = json.writeValueAsString(body);
        String timestamp = String.valueOf(Instant.now().getEpochSecond());
        try {
            var request = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(10))
                    .header("Content-Type", "application/json")
                    .header("X-PGaas-Timestamp", timestamp)
                    .header("X-PGaas-Signature", "sha256=" + sign(key.get(), timestamp + "." + payload))
                    .POST(HttpRequest.BodyPublishers.ofString(payload, StandardCharsets.UTF_8))
                    .build();
            int status = http.send(request, HttpResponse.BodyHandlers.discarding()).statusCode();
            if (status / 100 == 2) {
                log.info("Sent credentials of {} to {}", instance.database(), url);
                return new ProvisioningService.DeliveryOutcome(url, null, false);
            }
            return new ProvisioningService.DeliveryOutcome(url, "HTTP " + status, false);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return new ProvisioningService.DeliveryOutcome(url, "interrupted", false);
        } catch (Exception e) {
            String why = e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage());
            return new ProvisioningService.DeliveryOutcome(url, why.length() > 300 ? why.substring(0, 300) : why, false);
        }
    }

    static String sign(byte[] key, String message) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(message.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
