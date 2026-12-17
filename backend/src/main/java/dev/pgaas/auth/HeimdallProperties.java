package dev.pgaas.auth;

import java.util.List;
import java.util.Optional;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * "Sign in with Heimdall" (OpenID Connect), next to the password login. Off unless {@code clientSecret} is set.
 * <p>
 * {@code issuer} is Heimdall's address as browsers see it and as every token's {@code iss} says (in kind:
 * http://localhost:8196, the port-forward). {@code url} is where PGaas itself reaches Heimdall for tokens and keys (in
 * kind: the Service, since a pod cannot reach the laptop's localhost); blank means the issuer.
 * <p>
 * Roles come from the Heimdall account id ({@code sub}): {@code admins} get admin, {@code viewers} get viewer, and
 * anyone else is refused, even with a valid Heimdall account.
 */
@ConfigurationProperties(prefix = "pgaas.heimdall")
public record HeimdallProperties(String issuer, String url, String clientId, String clientSecret, List<String> admins,
        List<String> viewers) {

    public HeimdallProperties {
        issuer = trim(issuer == null || issuer.isBlank() ? "http://localhost:8196" : issuer);
        url = url == null || url.isBlank() ? issuer : trim(url);
        clientId = clientId == null || clientId.isBlank() ? "pgaas" : clientId.trim();
        admins = clean(admins);
        viewers = clean(viewers);
    }

    public boolean enabled() {
        return clientSecret != null && !clientSecret.isBlank();
    }

    /** The role for a Heimdall account id; empty when the account is on neither list. */
    public Optional<UserStore.Role> roleFor(String sub) {
        if (sub == null) {
            return Optional.empty();
        }
        if (admins.contains(sub)) {
            return Optional.of(UserStore.Role.admin);
        }
        return viewers.contains(sub) ? Optional.of(UserStore.Role.viewer) : Optional.empty();
    }

    private static String trim(String url) {
        return url.trim().replaceAll("/+$", "");
    }

    private static List<String> clean(List<String> subs) {
        return subs == null ? List.of() : subs.stream().map(String::trim).filter(s -> !s.isEmpty()).toList();
    }
}
