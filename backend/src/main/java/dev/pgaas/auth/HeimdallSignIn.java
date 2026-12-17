package dev.pgaas.auth;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserRequest;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserService;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.client.userinfo.OAuth2UserService;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.web.authentication.AuthenticationFailureHandler;
import org.springframework.security.web.authentication.AuthenticationSuccessHandler;
import org.springframework.web.server.ResponseStatusException;

/**
 * "Sign in with Heimdall": PGaas is a confidential client (secret + PKCE) and uses Spring Security's oauth2Login for
 * the protocol (state, nonce, code exchange, ID token signature and issuer). A sign-in in progress waits in the
 * metadata DB ({@link DbAuthorizationRequests}, so any replica can finish it); once back, the user gets an ordinary
 * PGaas session (the PGAAS_SESSION cookie, as after a password sign-in).
 *
 * The client registration is built here instead of from discovery, because browsers and PGaas reach Heimdall at
 * different addresses in kind (see {@link HeimdallProperties}), and so PGaas starts even when Heimdall is down.
 */
final class HeimdallSignIn {
    static final String REGISTRATION_ID = "heimdall";

    private static final Logger log = LoggerFactory.getLogger(HeimdallSignIn.class);

    private HeimdallSignIn() {}

    static ClientRegistrationRepository registrations(HeimdallProperties p) {
        return new InMemoryClientRegistrationRepository(ClientRegistration.withRegistrationId(REGISTRATION_ID)
                .clientName("Heimdall")
                .clientId(p.clientId())
                .clientSecret(p.clientSecret())
                .clientAuthenticationMethod(ClientAuthenticationMethod.CLIENT_SECRET_BASIC)
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .clientSettings(ClientRegistration.ClientSettings.builder().requireProofKey(true).build())
                .redirectUri("{baseUrl}/login/oauth2/code/{registrationId}")
                .scope("openid", "profile", "email")
                .issuerUri(p.issuer())
                .authorizationUri(p.issuer() + "/oauth2/authorize")
                .tokenUri(p.url() + "/oauth2/token")
                .jwkSetUri(p.url() + "/oauth2/jwks")
                // No user-info URI: the ID token already carries name and email, so there is no second call.
                .userNameAttributeName("sub")
                .build());
    }

    /** Lets a Heimdall account through only when its {@code sub} is on the admin or viewer list. */
    static OAuth2UserService<OidcUserRequest, OidcUser> users(HeimdallProperties p) {
        OidcUserService oidc = new OidcUserService();
        return request -> {
            OidcUser user = oidc.loadUser(request);
            UserStore.Role role = p.roleFor(user.getSubject()).orElseThrow(() -> {
                log.warn("Heimdall account {} ({}) signed in but is not on the admin or viewer list",
                        user.getSubject(), user.getEmail());
                return new OAuth2AuthenticationException(new OAuth2Error("not_allowed", user.getSubject(), null));
            });
            return new DefaultOidcUser(List.of(new SimpleGrantedAuthority("ROLE_" + role.name().toUpperCase())),
                    user.getIdToken(), user.getUserInfo(), "sub");
        };
    }

    /**
     * Back from Heimdall with a checked ID token: finds or creates the account's PGaas login, starts a PGaas session
     * and goes to the app. A password login that already has the account's name wins: then {@code ?signin=name-taken}.
     */
    static AuthenticationSuccessHandler success(HeimdallProperties p, UserStore users, SessionStore sessions,
            boolean secureCookie, Duration cookieAge) {
        return (req, res, auth) -> {
            OidcUser user = (OidcUser) auth.getPrincipal();
            UserStore.Role role = p.roleFor(user.getSubject()).orElseThrow();
            String target = "/";
            try {
                String username = users.heimdallSignIn(user.getSubject(), user.getEmail(),
                        user.getPreferredUsername(), role);
                String token = sessions.create(username);
                res.addHeader(HttpHeaders.SET_COOKIE, ResponseCookie.from(SessionAuthenticationFilter.COOKIE, token)
                        .httpOnly(true)
                        .secure(secureCookie || req.isSecure())
                        // Lax, not Strict: this answer ends a navigation that started at Heimdall.
                        .sameSite("Lax")
                        .path("/")
                        .maxAge(cookieAge)
                        .build()
                        .toString());
                log.info("'{}' signed in with Heimdall as {}", username, role);
            } catch (ResponseStatusException e) {
                log.warn("Heimdall sign-in of {} refused: {}", user.getSubject(), e.getReason());
                target = "/?signin=name-taken";
            }
            var session = req.getSession(false);
            if (session != null) session.invalidate();
            res.sendRedirect(req.getContextPath() + target);
        };
    }

    /**
     * Back to the login page with {@code ?signin=}: {@code not-allowed} (plus the {@code sub} to hand to an admin),
     * {@code cancelled} (refused at Heimdall) or {@code failed}.
     */
    static AuthenticationFailureHandler failure(UserStore users) {
        return (req, res, ex) -> {
            String target = "/?signin=failed";
            if (ex instanceof OAuth2AuthenticationException o) {
                String code = o.getError().getErrorCode();
                if ("not_allowed".equals(code)) {
                    // Taken off the lists: its PGaas login (and sessions) go too.
                    users.forgetHeimdall(o.getError().getDescription());
                    target = "/?signin=not-allowed&sub="
                            + URLEncoder.encode(o.getError().getDescription(), StandardCharsets.UTF_8);
                } else if ("access_denied".equals(code)) {
                    target = "/?signin=cancelled";
                } else {
                    log.warn("Heimdall sign-in failed: {}", ex.getMessage());
                }
            }
            var session = req.getSession(false);
            if (session != null) session.invalidate();
            res.sendRedirect(req.getContextPath() + target);
        };
    }
}
