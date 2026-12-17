package dev.pgaas.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.hasItem;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.pgaas.metadata.MetadataDb;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest
@AutoConfigureMockMvc
// Spring Boot turns metrics exporters off in tests; /actuator/prometheus is tested here.
@org.springframework.boot.micrometer.metrics.test.autoconfigure.AutoConfigureMetrics
@Testcontainers
class AuthTests {
    static final String ADMIN_PASSWORD = "first-admin-password";

    /** Watched server and metadata database in one. */
    @Container
    @ServiceConnection
    static PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:17-alpine");

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry r) {
        r.add("pgaas.metadata.url", postgres::getJdbcUrl);
        r.add("pgaas.metadata.username", postgres::getUsername);
        r.add("pgaas.metadata.password", postgres::getPassword);
        r.add("pgaas.auth.admin-username", () -> "root");
        r.add("pgaas.auth.admin-password", () -> ADMIN_PASSWORD);
    }

    @Autowired MockMvc mvc;
    @Autowired MetadataDb db;
    @Autowired UserStore users;

    @Test
    void heimdallAccountsGetALoginWithoutAPassword() {
        String name = users.heimdallSignIn("sub-rhea", "Rhea.Winter@admin.com", "rhea", UserStore.Role.admin);
        assertThat(name).isEqualTo("rhea.winter@admin.com");
        assertThat(users.isHeimdall(name)).isTrue();
        assertThat(users.verify(name, "!")).isEmpty(); // no password matches, not even the marker
        assertThat(users.matches(name, "!")).isFalse();
        assertThatThrownBy(() -> users.setPassword(name, "a-long-enough-password"))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        // The role follows the lists at every sign-in; the name stays.
        assertThat(users.heimdallSignIn("sub-rhea", "other@admin.com", null, UserStore.Role.viewer)).isEqualTo(name);
        assertThat(users.list()).anyMatch(u -> u.username().equals(name) && u.heimdall() && u.role() == UserStore.Role.viewer);
        // A password login keeps its name.
        assertThatThrownBy(() -> users.heimdallSignIn("sub-x", "root", null, UserStore.Role.viewer))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        users.forgetHeimdall("sub-rhea");
        assertThat(users.isHeimdall(name)).isFalse();
    }

    @Test
    void everythingButLoginAndProbesNeedsASession() throws Exception {
        mvc.perform(get("/api/servers")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/auth/me")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/users")).andExpect(status().isUnauthorized());
        mvc.perform(get("/actuator/metrics")).andExpect(status().isUnauthorized());
        mvc.perform(get("/actuator/health/liveness")).andExpect(status().isOk());
        // Prometheus metrics for the monitoring stack: public, everything else in actuator stays admin-only.
        mvc.perform(get("/actuator/prometheus")).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("jvm_memory_used_bytes")))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("http_server_requests_seconds_bucket")));
        mvc.perform(get("/api/auth/dev-accounts")).andExpect(status().isNotFound()); // off unless PGAAS_DEV_QUICK_LOGIN
        mvc.perform(get("/api/servers").cookie(new Cookie("PGAAS_SESSION", "made-up"))).andExpect(status().isUnauthorized());
    }

    @Test
    void loginNeedsTheCsrfTokenAndTheRightPassword() throws Exception {
        mvc.perform(post("/api/auth/login").contentType("application/json")
                .content(credentials("root", ADMIN_PASSWORD))).andExpect(status().isForbidden());
        mvc.perform(withCsrf(post("/api/auth/login")).contentType("application/json")
                .content(credentials("root", "wrong-password-123"))).andExpect(status().isUnauthorized());
        mvc.perform(withCsrf(post("/api/auth/login")).contentType("application/json")
                .content(credentials("nobody", "wrong-password-123"))).andExpect(status().isUnauthorized());
    }

    @Test
    void passwordsTravelOnlyEncryptedAndEachChallengeWorksOnce() throws Exception {
        // Plain text is refused outright, even when right.
        mvc.perform(withCsrf(post("/api/auth/login")).contentType("application/json")
                .content("{\"username\":\"root\",\"password\":\"" + ADMIN_PASSWORD + "\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/auth/challenge")).andExpect(status().isOk())
                .andExpect(jsonPath("$.algorithm").value("RSA-OAEP-256"))
                .andExpect(jsonPath("$.publicKey").isNotEmpty());

        // A captured request can't be sent again: its nonce is used up.
        String body = credentials("root", ADMIN_PASSWORD);
        mvc.perform(withCsrf(post("/api/auth/login")).contentType("application/json").content(body))
                .andExpect(status().isOk());
        mvc.perform(withCsrf(post("/api/auth/login")).contentType("application/json").content(body))
                .andExpect(status().isBadRequest());

        // Garbage and missing ciphertexts are refused without reaching the password check.
        mvc.perform(withCsrf(post("/api/auth/login")).contentType("application/json")
                .content("{\"username\":\"root\",\"credential\":\"bm90LWEtY2lwaGVydGV4dA==\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(withCsrf(post("/api/auth/login")).contentType("application/json")
                .content("{\"username\":\"root\"}")).andExpect(status().isBadRequest());
    }

    @Test
    void adminManagesUsersAndViewersOnlyWatch() throws Exception {
        Cookie admin = login("root", ADMIN_PASSWORD);
        mvc.perform(get("/api/auth/me").cookie(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("root"))
                .andExpect(jsonPath("$.role").value("admin"));
        // The browser keeps only the cookie; the table keeps only its hash.
        Integer raw = db.jdbc().queryForObject("SELECT count(*) FROM pgaas_sessions WHERE token_hash = ?",
                Integer.class, (Object) admin.getValue().getBytes());
        assertThat(raw).isZero();

        mvc.perform(withCsrf(post("/api/users")).cookie(admin).contentType("application/json")
                .content("{\"username\":\"alice\",\"credential\":\"" + seal("short") + "\",\"role\":\"viewer\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString("12 characters")));
        mvc.perform(post("/api/users").cookie(admin).contentType("application/json")
                .content("{\"username\":\"alice\",\"credential\":\"" + seal("alice-password-1") + "\",\"role\":\"viewer\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(withCsrf(post("/api/users")).cookie(admin).contentType("application/json")
                .content("{\"username\":\"alice\",\"credential\":\"" + seal("alice-password-1") + "\",\"role\":\"viewer\"}"))
                .andExpect(status().isCreated());
        mvc.perform(withCsrf(post("/api/users")).cookie(admin).contentType("application/json")
                .content("{\"username\":\"alice\",\"credential\":\"" + seal("alice-password-1") + "\",\"role\":\"viewer\"}"))
                .andExpect(status().isConflict());
        mvc.perform(get("/api/users").cookie(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].username", hasItem("alice")))
                .andExpect(jsonPath("$[0].password_hash").doesNotExist());

        Cookie alice = login("alice", "alice-password-1");
        mvc.perform(get("/api/servers").cookie(alice)).andExpect(status().isOk());
        mvc.perform(get("/api/users").cookie(alice)).andExpect(status().isForbidden());
        mvc.perform(get("/actuator/metrics").cookie(alice)).andExpect(status().isForbidden());

        // A role change applies to sessions already open.
        mvc.perform(withCsrf(put("/api/users/alice/role")).cookie(admin).contentType("application/json")
                .content("{\"role\":\"admin\"}")).andExpect(status().isNoContent());
        mvc.perform(get("/api/users").cookie(alice)).andExpect(status().isOk());

        // Resetting a password signs the user out everywhere.
        mvc.perform(withCsrf(put("/api/users/alice/password")).cookie(admin).contentType("application/json")
                .content("{\"credential\":\"" + seal("alice-password-2") + "\"}")).andExpect(status().isNoContent());
        mvc.perform(get("/api/servers").cookie(alice)).andExpect(status().isUnauthorized());

        mvc.perform(withCsrf(delete("/api/users/root")).cookie(admin)).andExpect(status().isConflict());
        mvc.perform(withCsrf(delete("/api/users/alice")).cookie(admin)).andExpect(status().isNoContent());
        mvc.perform(withCsrf(delete("/api/users/alice")).cookie(admin)).andExpect(status().isNotFound());
    }

    @Test
    void theLastAdminStays() throws Exception {
        Cookie admin = login("root", ADMIN_PASSWORD);
        mvc.perform(withCsrf(put("/api/users/root/role")).cookie(admin).contentType("application/json")
                .content("{\"role\":\"viewer\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("PGaas needs at least one admin"));
    }

    @Test
    void fiveWrongPasswordsLockTheAccountUntilAnAdminResetsIt() throws Exception {
        Cookie admin = login("root", ADMIN_PASSWORD);
        mvc.perform(withCsrf(post("/api/users")).cookie(admin).contentType("application/json")
                .content("{\"username\":\"bob\",\"credential\":\"" + seal("bob-password-01") + "\",\"role\":\"viewer\"}"))
                .andExpect(status().isCreated());
        for (int i = 0; i < UserStore.MAX_FAILURES; i++) {
            mvc.perform(withCsrf(post("/api/auth/login")).contentType("application/json")
                    .content(credentials("bob", "not-bobs-password"))).andExpect(status().isUnauthorized());
        }
        mvc.perform(withCsrf(post("/api/auth/login")).contentType("application/json")
                .content(credentials("bob", "bob-password-01"))).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/users").cookie(admin))
                .andExpect(jsonPath("$[?(@.username == 'bob')].locked").value(hasItem(true)));

        mvc.perform(withCsrf(put("/api/users/bob/password")).cookie(admin).contentType("application/json")
                .content("{\"credential\":\"" + seal("bob-password-02") + "\"}")).andExpect(status().isNoContent());
        login("bob", "bob-password-02");
    }

    @Test
    void logoutAndPasswordChangeEndSessions() throws Exception {
        Cookie admin = login("root", ADMIN_PASSWORD);
        mvc.perform(withCsrf(post("/api/users")).cookie(admin).contentType("application/json")
                .content("{\"username\":\"carol\",\"credential\":\"" + seal("carol-password-1") + "\",\"role\":\"viewer\"}"))
                .andExpect(status().isCreated());
        Cookie laptop = login("carol", "carol-password-1");
        Cookie phone = login("carol", "carol-password-1");

        mvc.perform(withCsrf(post("/api/auth/password")).cookie(laptop).contentType("application/json")
                .content(change("wrong-one-12345", "carol-password-2")))
                .andExpect(status().isForbidden());
        var changed = mvc.perform(withCsrf(post("/api/auth/password")).cookie(laptop).contentType("application/json")
                        .content(change("carol-password-1", "carol-password-2")))
                .andExpect(status().isNoContent()).andReturn();
        Cookie fresh = changed.getResponse().getCookie("PGAAS_SESSION");
        assertThat(fresh).isNotNull();
        mvc.perform(get("/api/auth/me").cookie(phone)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/auth/me").cookie(fresh)).andExpect(status().isOk());

        mvc.perform(withCsrf(post("/api/auth/logout")).cookie(fresh)).andExpect(status().isNoContent());
        mvc.perform(get("/api/auth/me").cookie(fresh)).andExpect(status().isUnauthorized());
    }

    private Cookie login(String username, String password) throws Exception {
        var result = mvc.perform(withCsrf(post("/api/auth/login")).contentType("application/json")
                        .content(credentials(username, password)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value(username))
                .andReturn();
        Cookie session = result.getResponse().getCookie("PGAAS_SESSION");
        assertThat(session).isNotNull();
        assertThat(session.isHttpOnly()).isTrue();
        assertThat(result.getResponse().getHeader("Set-Cookie")).contains("SameSite=Strict");
        return session;
    }

    /** What the UI does: fetch the XSRF-TOKEN cookie once, then echo it in X-XSRF-TOKEN. */
    private MockHttpServletRequestBuilder withCsrf(MockHttpServletRequestBuilder request) throws Exception {
        Cookie token = mvc.perform(get("/api/auth/csrf")).andExpect(status().isNoContent())
                .andReturn().getResponse().getCookie("XSRF-TOKEN");
        assertThat(token).isNotNull();
        return request.cookie(token).header("X-XSRF-TOKEN", token.getValue());
    }

    private String credentials(String username, String password) throws Exception {
        return "{\"username\":\"" + username + "\",\"credential\":\"" + seal(password) + "\"}";
    }

    private String seal(String password) throws Exception {
        return Sealed.seal(mvc, password)[0];
    }

    private String change(String current, String next) throws Exception {
        String[] sealed = Sealed.seal(mvc, current, next);
        return "{\"current\":\"" + sealed[0] + "\",\"next\":\"" + sealed[1] + "\"}";
    }
}
