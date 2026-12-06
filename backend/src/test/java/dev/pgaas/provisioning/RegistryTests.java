package dev.pgaas.provisioning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.sun.net.httpserver.HttpServer;
import dev.pgaas.metadata.MetadataDb;
import dev.pgaas.registry.AppTokenStore;
import dev.pgaas.registry.RegistryService;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.sql.DriverManager;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.core.env.Environment;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.json.JsonMapper;

/** An app listed in the registry asks for its database; PGaas sends the credentials to the app's url. */
// Closes the app when done, so its scheduled jobs stop before this class's containers do.
@DirtiesContext
@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers
class RegistryTests {

    @Container
    @ServiceConnection
    static PostgreSQLContainer metadata = new PostgreSQLContainer("postgres:17-alpine");

    @Container
    static PostgreSQLContainer managed = new PostgreSQLContainer("postgres:17-alpine");

    /** Stands in for the app: records what it receives and answers 500 to the first `failFirst` calls. */
    record Received(String path, String timestamp, String signature, String body) {}

    static final List<Received> received = new CopyOnWriteArrayList<>();
    static final AtomicInteger failFirst = new AtomicInteger(1);
    static final HttpServer app = startApp();
    static final Path registryFile = tempFile();

    static HttpServer startApp() {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/", exchange -> {
                String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
                int status = failFirst.getAndDecrement() > 0 ? 500 : 204;
                if (status == 204) {
                    received.add(new Received(exchange.getRequestURI().getPath(),
                            exchange.getRequestHeaders().getFirst("X-PGaas-Timestamp"),
                            exchange.getRequestHeaders().getFirst("X-PGaas-Signature"), body));
                }
                exchange.sendResponseHeaders(status, -1);
                exchange.close();
            });
            server.start();
            return server;
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    static Path tempFile() {
        try {
            return Files.createTempFile("databases", ".json");
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    static String appUrl() {
        return "http://127.0.0.1:" + app.getAddress().getPort() + "/orders/";
    }

    @AfterAll
    static void stop() {
        app.stop(0);
    }

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry p) throws IOException {
        p.add("pgaas.metadata.url", metadata::getJdbcUrl);
        p.add("pgaas.metadata.username", metadata::getUsername);
        p.add("pgaas.metadata.password", metadata::getPassword);
        p.add("pgaas.auth.admin-password", () -> "first-admin-password");
        p.add("pgaas.provisioning.enabled", () -> "true");
        p.add("pgaas.provisioning.admin-url", managed::getJdbcUrl);
        p.add("pgaas.provisioning.admin-user", managed::getUsername);
        p.add("pgaas.provisioning.admin-password", managed::getPassword);
        p.add("pgaas.provisioning.endpoint", () -> managed.getHost() + ":" + managed.getMappedPort(5432));
        p.add("pgaas.provisioning.token", () -> "test-token-for-provisioning-only-32-bytes");
        byte[] key = new byte[32];
        new SecureRandom().nextBytes(key);
        p.add("pgaas.provisioning.password-key", () -> Base64.getEncoder().encodeToString(key));
        p.add("pgaas.registry.source", () -> "file:" + registryFile);
        p.add("pgaas.registry.poll-seconds", () -> "3600");
        p.add("pgaas.registry.retry-seconds", () -> "1");
    }

    @Autowired MockMvc mvc;
    @Autowired RegistryService registry;
    @Autowired AppTokenStore tokens;
    @Autowired JsonMapper json;
    @Autowired Environment environment;
    @Autowired MetadataDb metadataDb;

    @Test
    void registeredAppsGetTheirDatabaseCredentialsPostedToTheirUrl() throws Exception {
        // Just after a start, before the registry was read (here the file is still empty): "try again", not 403.
        assertThat(registry.loaded()).isFalse();
        String early = tokens.issue("orders", "dev", "root");
        mvc.perform(post("/api/v1/databases/orders/dev").header("Authorization", "Bearer " + early))
                .andExpect(status().isServiceUnavailable())
                .andExpect(header().string("Retry-After", "10"));
        tokens.revoke("orders", "dev");

        writeRegistry("""
                {"databases": [
                  {"app": "orders", "env": "dev", "url": "%s"},
                  {"app": "billing", "env": "qa", "url": "http://billing.example:8080"},
                  {"app": "orders", "env": "dev", "url": "http://elsewhere.example"},
                  {"app": "Bad_App", "env": "dev", "url": "http://x.example"},
                  {"app": "shop", "env": "moon", "url": "http://x.example"},
                  {"app": "shop", "env": "dev", "url": "ftp://x.example"}
                ]}""".formatted(appUrl()));
        var snapshot = registry.reload();
        assertThat(snapshot.error()).isNull();
        assertThat(snapshot.entries()).extracting(RegistryService.Entry::app).containsExactly("orders", "billing");
        assertThat(snapshot.problems()).hasSize(4).anyMatch(p -> p.startsWith("orders/dev: listed twice"));

        var admin = user("root").roles("ADMIN");
        mvc.perform(get("/api/registry").with(user("vic").roles("VIEWER"))).andExpect(status().isForbidden());
        mvc.perform(get("/api/registry").with(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.entries[0].database").value("orders-dev-host-request-db"))
                .andExpect(jsonPath("$.entries[0].sendsTo").value(appUrl() + "pgaas/credentials"))
                .andExpect(jsonPath("$.entries[0].tokenIssuedAt").doesNotExist());
        mvc.perform(post("/api/registry/shop/dev/token").with(admin).with(csrf())).andExpect(status().isNotFound());

        // No token, or another entry's token, gets nothing.
        mvc.perform(post("/api/v1/databases/orders/dev")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/databases/orders/dev").header("Authorization", "Bearer pgaas_made_up"))
                .andExpect(status().isUnauthorized());
        String orders = issue(admin, "orders", "dev");
        String billing = issue(admin, "billing", "qa");
        mvc.perform(post("/api/v1/databases/orders/dev").header("Authorization", "Bearer " + billing))
                .andExpect(status().isForbidden());

        // The app asks; the answer holds no credentials. The first delivery fails and is retried.
        mvc.perform(post("/api/v1/databases/orders/dev").header("Authorization", "Bearer " + orders))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.database").value("orders-dev-host-request-db"))
                .andExpect(jsonPath("$.sendsTo").value(appUrl() + "pgaas/credentials"))
                .andExpect(jsonPath("$.password").doesNotExist());
        waitFor(() -> received.size() == 1);
        Received got = received.getFirst();
        assertThat(got.path()).isEqualTo("/orders/pgaas/credentials");
        // The app checks the signature with the SHA-256 of its token.
        String expected = CredentialDelivery.sign(AppTokenStore.hash(orders), got.timestamp() + "." + got.body());
        assertThat(got.signature()).isEqualTo("sha256=" + expected);
        Map<?, ?> creds = json.readValue(got.body(), Map.class);
        assertThat(creds.get("database")).isEqualTo("orders-dev-host-request-db");
        assertThat((String) creds.get("jdbcUrl")).endsWith("/orders-dev-host-request-db");
        try (var connection = DriverManager.getConnection(
                "jdbc:postgresql://" + managed.getHost() + ":" + managed.getMappedPort(5432) + "/orders-dev-host-request-db",
                (String) creds.get("username"), (String) creds.get("password"));
             var statement = connection.createStatement()) {
            statement.execute("CREATE TABLE orders (id int)");
        }
        mvc.perform(get("/api/v1/databases/orders/dev").header("Authorization", "Bearer " + orders))
                .andExpect(jsonPath("$.status").value("Ready"))
                .andExpect(jsonPath("$.delivery").value("Delivered"));
        mvc.perform(get("/api/registry").with(admin))
                .andExpect(jsonPath("$.entries[0].delivery").value("Delivered"))
                .andExpect(jsonPath("$.entries[0].deliveryAttempts").value(2))
                .andExpect(jsonPath("$.entries[0].tokenIssuedBy").value("root"));

        // Asking again re-sends the same database's credentials.
        mvc.perform(post("/api/v1/databases/orders/dev").header("Authorization", "Bearer " + orders))
                .andExpect(status().isAccepted());
        waitFor(() -> received.size() == 2);
        assertThat(json.readValue(received.get(1).body(), Map.class).get("password")).isEqualTo(creds.get("password"));

        // Taken out of the registry: refused, even with a valid token.
        writeRegistry("""
                {"databases": [{"app": "orders", "env": "dev", "url": "%s"}]}""".formatted(appUrl()));
        registry.reload();
        mvc.perform(post("/api/v1/databases/billing/qa").header("Authorization", "Bearer " + billing))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value("billing/qa is not in registry/databases.json"));

        // A broken file keeps the last good list.
        writeRegistry("{ not json");
        assertThat(registry.reload().entries()).hasSize(1);
        assertThat(registry.snapshot().error()).isNotNull();

        mvc.perform(delete("/api/registry/orders/dev/token").with(admin).with(csrf())).andExpect(status().isNoContent());
        mvc.perform(post("/api/v1/databases/orders/dev").header("Authorization", "Bearer " + orders))
                .andExpect(status().isUnauthorized());

        // A restart while the file cannot be read (GitHub down): the copy saved in the database, at once.
        var restarted = new RegistryService(environment, json, metadataDb);
        assertThat(restarted.loaded()).isFalse();
        var copy = restarted.reload();
        assertThat(restarted.loaded()).isTrue();
        assertThat(copy.fromCopy()).isTrue();
        assertThat(copy.error()).isNotNull();
        assertThat(copy.entries()).extracting(RegistryService.Entry::app).containsExactly("orders");
        // Postgres keeps microseconds and rounds the rest, so the copy is within a microsecond of the read.
        assertThat(copy.loadedAt()).isCloseTo(registry.snapshot().loadedAt(),
                org.assertj.core.api.Assertions.within(1, java.time.temporal.ChronoUnit.MICROS));
        // Still down at the next poll: the copy stays.
        assertThat(restarted.reload().fromCopy()).isTrue();

        // The file can be read again: it replaces the copy, and the database copy follows it.
        writeRegistry("""
                {"databases": [{"app": "orders", "env": "dev", "url": "%s"},
                               {"app": "billing", "env": "qa", "url": "%s"}]}""".formatted(appUrl(), appUrl()));
        var fresh = restarted.reload();
        assertThat(fresh.fromCopy()).isFalse();
        assertThat(fresh.error()).isNull();
        assertThat(fresh.entries()).hasSize(2);
        writeRegistry("{ not json");
        assertThat(new RegistryService(environment, json, metadataDb).reload().entries()).hasSize(2);
        mvc.perform(get("/api/registry").with(admin)).andExpect(jsonPath("$.fromCopy").value(false));

        // A source that refuses the connection (in some JDKs an error without a message), with no copy saved for it: not
        // loaded, and the error is still reported.
        var refusing = new MockEnvironment().withProperty("pgaas.registry.source", "http://127.0.0.1:1/databases.json");
        var unreachable = new RegistryService(refusing, json, metadataDb).reload();
        assertThat(unreachable.loadedAt()).isNull();
        assertThat(unreachable.fromCopy()).isFalse();
        assertThat(unreachable.error()).isNotBlank();
    }

    @Test
    void aPgaasPerEnvironmentServesOnlyItsOwnEntries() throws IOException {
        java.nio.file.Path file = java.nio.file.Files.createTempFile("registry-envs", ".json");
        java.nio.file.Files.writeString(file, """
                {"databases": [{"app": "orders", "env": "dev", "url": "http://orders-pgaas-agent.product-dev.svc:8080"},
                               {"app": "orders", "env": "qa", "url": "http://orders-pgaas-agent.product-qa.svc:8080"},
                               {"app": "billing", "env": "prod", "url": "http://billing-pgaas-agent.product-prod.svc:8080"},
                               {"app": "bad", "env": "nope", "url": "http://bad:8080"}]}""");
        var qa = new RegistryService(new MockEnvironment()
                .withProperty("pgaas.registry.source", "file:" + file)
                .withProperty("pgaas.registry.environments", "qa"), json, metadataDb);
        var snapshot = qa.reload();
        assertThat(snapshot.entries()).extracting(e -> e.app() + "/" + e.env()).containsExactly("orders/qa");
        assertThat(qa.find("orders", "dev")).isEmpty();
        assertThat(qa.serves()).containsExactly("qa");
        // Entries of other environments are not problems; a bad entry still is.
        assertThat(snapshot.problems()).hasSize(1).first().asString().startsWith("bad/nope");

        var all = new RegistryService(new MockEnvironment().withProperty("pgaas.registry.source", "file:" + file),
                json, metadataDb).reload();
        assertThat(all.entries()).hasSize(3);
    }

    private String issue(org.springframework.test.web.servlet.request.RequestPostProcessor admin, String app, String env)
            throws Exception {
        var result = mvc.perform(post("/api/registry/{app}/{env}/token", app, env).with(admin).with(csrf()))
                .andExpect(status().isOk()).andReturn();
        String token = (String) json.readValue(result.getResponse().getContentAsString(), Map.class).get("token");
        assertThat(token).startsWith("pgaas_");
        return token;
    }

    private static void writeRegistry(String content) throws IOException {
        Files.writeString(registryFile, content);
    }

    private static void waitFor(java.util.function.BooleanSupplier done) throws InterruptedException {
        long deadline = System.nanoTime() + 20_000_000_000L;
        while (!done.getAsBoolean() && System.nanoTime() < deadline) Thread.sleep(100);
        assertThat(done.getAsBoolean()).as("in time").isTrue();
    }
}
