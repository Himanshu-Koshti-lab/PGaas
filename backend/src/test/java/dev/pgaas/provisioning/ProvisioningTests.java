package dev.pgaas.provisioning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.security.SecureRandom;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Base64;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers
class ProvisioningTests {
    private static final String TOKEN = "test-token-for-provisioning-only-32-bytes";
    private static final String PASSWORD_KEY = randomKey();

    @Container
    @ServiceConnection
    static PostgreSQLContainer metadata = new PostgreSQLContainer("postgres:17-alpine");

    @Container
    static PostgreSQLContainer managed = new PostgreSQLContainer("postgres:17-alpine");

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry properties) {
        String prefix = "pgaas.provisioning.";
        properties.add(prefix + "enabled", () -> "true");
        properties.add("pgaas.metadata.url", metadata::getJdbcUrl);
        properties.add("pgaas.metadata.username", metadata::getUsername);
        properties.add("pgaas.metadata.password", metadata::getPassword);
        properties.add("pgaas.auth.admin-password", () -> "first-admin-password");
        properties.add(prefix + "admin-url", managed::getJdbcUrl);
        properties.add(prefix + "admin-user", managed::getUsername);
        properties.add(prefix + "admin-password", managed::getPassword);
        properties.add(prefix + "endpoint", () -> managed.getHost() + ":" + managed.getMappedPort(5432));
        properties.add(prefix + "token", () -> TOKEN);
        properties.add(prefix + "password-key", () -> PASSWORD_KEY);
    }

    @Autowired MockMvc mvc;
    @Autowired ProvisioningService service;

    @Test
    void provisionsWritableDatabasesOnceAndRestrictsAccess() throws Exception {
        mvc.perform(get("/api/instances")).andExpect(status().isUnauthorized());
        mvc.perform(create("orders", "request-1")).andExpect(status().isAccepted());
        mvc.perform(create("orders", "request-1")).andExpect(status().isAccepted());
        mvc.perform(create("billing", "request-1")).andExpect(status().isConflict());
        assertThat(service.list()).hasSize(1);
        mvc.perform(create("billing", "request-2")).andExpect(status().isAccepted());

        long deadline = System.nanoTime() + 10_000_000_000L;
        while (service.list().stream().anyMatch(row -> row.status().equals("Provisioning"))
                && System.nanoTime() < deadline) {
            Thread.sleep(100);
        }
        var instances = service.list();
        assertThat(instances).extracting(ProvisioningService.Instance::status).containsOnly("Ready");
        var first = instances.getFirst();
        var second = instances.getLast();
        var credentials = service.details(first);
        mvc.perform(get("/api/instances/{id}/connection", first.id())).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/instances/{id}/connection", first.id()).header("Authorization", "Bearer " + TOKEN))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.database").value(credentials.database()))
                .andExpect(jsonPath("$.password").value(credentials.password()));

        try (var connection = DriverManager.getConnection(url(first), credentials.username(), credentials.password());
             var statement = connection.createStatement()) {
            statement.execute("CREATE TABLE orders (id integer PRIMARY KEY)");
            assertThat(statement.executeUpdate("INSERT INTO orders VALUES (1)")).isEqualTo(1);
        }
        assertThatThrownBy(() -> DriverManager.getConnection(url(second), credentials.username(), credentials.password()))
                .isInstanceOf(SQLException.class);
    }

    @Test
    @WithMockUser(roles = "ADMIN")
    void signedInAdminsNeedNoToken() throws Exception {
        mvc.perform(get("/api/instances")).andExpect(status().isOk());
        // A session alone is not enough to create: the UI sends the CSRF token too.
        mvc.perform(post("/api/instances").header("Idempotency-Key", "session-1").contentType("application/json")
                .content("{\"name\":\"session\"}")).andExpect(status().isForbidden());
        // With it the request gets through to validation (an invalid name, so no database is made here).
        mvc.perform(post("/api/instances").with(csrf()).header("Idempotency-Key", "session-1")
                .contentType("application/json").content("{\"name\":\"Not Valid\"}")).andExpect(status().isBadRequest());
        // With an Authorization header only the token counts.
        mvc.perform(get("/api/instances").header("Authorization", "Bearer wrong")).andExpect(status().isUnauthorized());
    }

    @Test
    @WithMockUser(roles = "VIEWER")
    void viewersCannotProvision() throws Exception {
        mvc.perform(get("/api/instances")).andExpect(status().isForbidden());
    }

    @Test
    void rejectsPlaceholderPasswordKeys() {
        var env = new MockEnvironment();
        for (String setting : List.of("admin-url", "admin-user", "admin-password", "endpoint")) {
            env.setProperty("pgaas.provisioning." + setting, "unused");
        }
        for (String key : List.of(Base64.getEncoder().encodeToString(new byte[32]),
                Base64.getEncoder().encodeToString("a".repeat(32).getBytes()),
                Base64.getEncoder().encodeToString(new byte[16]))) {
            env.setProperty("pgaas.provisioning.password-key", key);
            assertThatThrownBy(() -> new ProvisioningService(null, env))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("32 random bytes");
        }
    }

    private static String randomKey() {
        byte[] key = new byte[32];
        new SecureRandom().nextBytes(key);
        return Base64.getEncoder().encodeToString(key);
    }

    private static String url(ProvisioningService.Instance instance) {
        return "jdbc:postgresql://" + managed.getHost() + ":" + managed.getMappedPort(5432) + "/" + instance.database();
    }

    private static MockHttpServletRequestBuilder create(String name, String key) {
        return post("/api/instances").header("Authorization", "Bearer " + TOKEN)
                .header("Idempotency-Key", key).contentType("application/json")
                .content("{\"name\":\"" + name + "\"}");
    }
}
