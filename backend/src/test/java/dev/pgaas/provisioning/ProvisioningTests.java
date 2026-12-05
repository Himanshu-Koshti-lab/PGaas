package dev.pgaas.provisioning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasItems;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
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
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

// Closes the app when done, so its scheduled jobs stop before this class's containers do.
@DirtiesContext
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
        properties.add(prefix + "external-endpoint", () -> "localhost:15432");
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
        assertThat(legacy()).hasSize(1);
        mvc.perform(create("billing", "request-2")).andExpect(status().isAccepted());

        long deadline = System.nanoTime() + 10_000_000_000L;
        while (service.list().stream().anyMatch(row -> row.status().equals("Provisioning"))
                && System.nanoTime() < deadline) {
            Thread.sleep(100);
        }
        var instances = legacy();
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
        // With it the request gets through to validation (no app or env, so no database is made here).
        mvc.perform(post("/api/instances").with(csrf()).header("Idempotency-Key", "session-1")
                .contentType("application/json").content("{\"name\":\"legacy\"}")).andExpect(status().isBadRequest());
        // With an Authorization header only the token counts.
        mvc.perform(get("/api/instances").header("Authorization", "Bearer wrong")).andExpect(status().isUnauthorized());
    }

    @Test
    void adminsCreateAppEnvUserDatabasesViewersCannot() throws Exception {
        var alice = user("alice", "ADMIN");
        var bob = user("bob.smith", "ADMIN");
        var viewer = user("vic", "VIEWER");
        mvc.perform(get("/api/instances/available").with(alice))
                .andExpect(status().isOk()).andExpect(jsonPath("$.environments[0]").value("dev"));
        mvc.perform(get("/api/instances/available").with(viewer)).andExpect(status().isForbidden());
        mvc.perform(get("/api/instances").with(viewer)).andExpect(status().isForbidden());
        mvc.perform(userCreate(viewer, "{\"app\":\"orders\",\"env\":\"dev\"}", "vic-1"))
                .andExpect(status().isForbidden());

        mvc.perform(userCreate(alice, "{\"app\":\"orders\",\"env\":\"dev\"}", "alice-1"))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.database").value("orders-dev-alice-db"))
                .andExpect(jsonPath("$.owner").value("alice"));
        // Asking again, even with a new key, returns the same database.
        mvc.perform(userCreate(alice, "{\"app\":\"orders\",\"env\":\"dev\"}", "alice-2"))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.database").value("orders-dev-alice-db"));
        mvc.perform(userCreate(alice, "{\"app\":\"orders\",\"env\":\"qa\"}", "alice-1"))
                .andExpect(status().isConflict());
        mvc.perform(userCreate(alice, "{\"app\":\"Orders\",\"env\":\"dev\"}", "alice-3")).andExpect(status().isBadRequest());
        mvc.perform(userCreate(alice, "{\"app\":\"orders\",\"env\":\"moon\"}", "alice-4")).andExpect(status().isBadRequest());
        mvc.perform(userCreate(alice, "{\"app\":\"orders\"}", "alice-5")).andExpect(status().isBadRequest());
        // Dots and underscores in a username become hyphens.
        mvc.perform(userCreate(bob, "{\"app\":\"billing-api\",\"env\":\"prod\"}", "bob-1"))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.database").value("billing-api-prod-bob-smith-db"));

        mvc.perform(get("/api/instances").with(alice))
                .andExpect(jsonPath("$[*].database", hasItems("orders-dev-alice-db", "billing-api-prod-bob-smith-db")));

        long deadline = System.nanoTime() + 10_000_000_000L;
        while (service.list().stream().anyMatch(row -> row.status().equals("Provisioning")) && System.nanoTime() < deadline) {
            Thread.sleep(100);
        }
        var orders = service.list().stream().filter(i -> "orders-dev-alice-db".equals(i.database())).findFirst().orElseThrow();
        assertThat(orders.status()).isEqualTo("Ready");
        mvc.perform(get("/api/instances/{id}/connection", orders.id()).with(viewer)).andExpect(status().isForbidden());
        var details = service.details(orders);
        mvc.perform(get("/api/instances/{id}/connection", orders.id()).with(alice))
                .andExpect(status().isOk()).andExpect(jsonPath("$.database").value("orders-dev-alice-db"))
                .andExpect(jsonPath("$.externalEndpoint").value("localhost:15432"));
        try (var connection = DriverManager.getConnection(
                "jdbc:postgresql://" + managed.getHost() + ":" + managed.getMappedPort(5432) + "/orders-dev-alice-db",
                details.username(), details.password());
             var statement = connection.createStatement()) {
            statement.execute("CREATE TABLE things (id int)");
        }
        String url = "jdbc:postgresql://" + managed.getHost() + ":" + managed.getMappedPort(5432) + "/orders-dev-alice-db";

        // Wipe: the data goes, the database and login stay.
        mvc.perform(post("/api/instances/{id}/wipe", orders.id()).with(viewer).with(csrf()).param("confirm", "orders-dev-alice-db"))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/instances/{id}/wipe", orders.id()).with(alice).param("confirm", "orders-dev-alice-db"))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/instances/{id}/wipe", orders.id()).with(alice).with(csrf()).param("confirm", "orders"))
                .andExpect(status().isBadRequest());
        try (var open = DriverManager.getConnection(url, details.username(), details.password())) {
            // An app still connected is disconnected by the wipe.
            mvc.perform(post("/api/instances/{id}/wipe", orders.id()).with(alice).with(csrf()).param("confirm", "orders-dev-alice-db"))
                    .andExpect(status().isNoContent());
            assertThat(open.isValid(2)).isFalse();
        }
        try (var connection = DriverManager.getConnection(url, details.username(), details.password());
             var statement = connection.createStatement();
             var rs = statement.executeQuery("SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")) {
            rs.next();
            assertThat(rs.getInt(1)).isZero();
            statement.execute("CREATE TABLE fresh (id int)");
        }

        // Delete: the database and login go, and PGaas forgets it.
        mvc.perform(delete("/api/instances/{id}", orders.id()).with(alice).with(csrf()).param("confirm", "nope"))
                .andExpect(status().isBadRequest());
        mvc.perform(delete("/api/instances/{id}", orders.id()).with(alice).with(csrf()).param("confirm", "orders-dev-alice-db"))
                .andExpect(status().isNoContent());
        assertThatThrownBy(() -> DriverManager.getConnection(url, details.username(), details.password()))
                .isInstanceOf(SQLException.class);
        assertThat(service.find(orders.id())).isNull();
        mvc.perform(delete("/api/instances/{id}", orders.id()).with(alice).with(csrf()).param("confirm", "orders-dev-alice-db"))
                .andExpect(status().isNotFound());
        // Asking again makes a new, empty one.
        mvc.perform(userCreate(alice, "{\"app\":\"orders\",\"env\":\"dev\"}", "alice-again"))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.status").value("Provisioning"));
    }

    /** Databases asked for by name with the token, as in 0.7.0 (other tests add user-owned ones). */
    private List<ProvisioningService.Instance> legacy() {
        return service.list().stream().filter(i -> i.owner() == null).toList();
    }

    private static RequestPostProcessor user(String name, String role) {
        return SecurityMockMvcRequestPostProcessors.user(name).roles(role);
    }

    private static MockHttpServletRequestBuilder userCreate(RequestPostProcessor who, String body, String key) {
        return post("/api/instances").with(who).with(csrf()).header("Idempotency-Key", key)
                .contentType("application/json").content(body);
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
