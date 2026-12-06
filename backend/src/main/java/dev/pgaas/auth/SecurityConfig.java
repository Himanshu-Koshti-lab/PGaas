package dev.pgaas.auth;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;

/**
 * Who may call what. The UI's files are public (they hold no data); the login endpoints and health
 * probes are public; everything else under /api needs a signed-in user, and user management, the
 * other actuator endpoints and managed databases need an admin.
 *
 * Sessions live in the metadata database (see SessionStore), so Spring's HTTP session is not used.
 * CSRF uses the double-submit cookie (XSRF-TOKEN cookie, X-XSRF-TOKEN header). Requests that carry
 * a bearer token are exempt: a browser cannot add that header to a cross-site request. So is the app
 * API under /api/v1, which accepts only app tokens and never a session.
 */
@Configuration
public class SecurityConfig {

    @Bean
    SecurityFilterChain api(HttpSecurity http, SessionStore sessions) throws Exception {
        http
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(c -> c.spa().ignoringRequestMatchers(r -> {
                    String auth = r.getHeader("Authorization");
                    return auth != null && auth.startsWith("Bearer ");
                }).ignoringRequestMatchers("/api/v1/**"))
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .exceptionHandling(e -> e.authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)))
                .addFilterBefore(new SessionAuthenticationFilter(sessions), AnonymousAuthenticationFilter.class)
                .authorizeHttpRequests(a -> a
                        .requestMatchers("/api/auth/csrf", "/api/auth/challenge", "/api/auth/login", "/api/auth/logout", "/api/auth/dev-accounts").permitAll()
                        .requestMatchers("/actuator/health", "/actuator/health/**").permitAll()
                        // Metrics for the monitoring stack's Prometheus: no data, no secrets.
                        .requestMatchers("/actuator/prometheus").permitAll()
                        // Bearer-token clients; the controller checks the token or an admin session itself.
                        .requestMatchers("/api/instances", "/api/instances/**").permitAll()
                        // Registry apps: the controller checks the app's token.
                        .requestMatchers("/api/v1/databases/**").permitAll()
                        .requestMatchers("/api/users", "/api/users/**", "/api/registry", "/api/registry/**", "/actuator/**").hasRole("ADMIN")
                        .requestMatchers("/api/**").authenticated()
                        .anyRequest().permitAll());
        return http.build();
    }
}
