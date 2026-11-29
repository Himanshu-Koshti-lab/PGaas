package dev.pgaas;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.lessThanOrEqualTo;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import dev.pgaas.pg.DatabaseRegistry;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@Testcontainers
class PgaasApplicationTests {

    @Container
    @ServiceConnection
    static PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:17-alpine").withDatabaseName("demo");

    /** Admin session standing in for another client: owns the fixtures and leaves a last query behind. */
    static Connection admin;

    @BeforeAll
    static void fixtures() throws Exception {
        admin = postgres.createConnection("");
        try (Statement st = admin.createStatement()) {
            st.execute("CREATE TABLE customers (id bigserial PRIMARY KEY, name text NOT NULL)");
            st.execute("CREATE TABLE orders (id bigserial PRIMARY KEY, customer_id bigint REFERENCES customers, total numeric(10,2) DEFAULT 0)");
            st.execute("CREATE INDEX orders_customer_idx ON orders (customer_id)");
            st.execute("INSERT INTO customers (name) VALUES ('a'), ('b')");
            st.execute("ANALYZE customers");
            st.execute("CREATE DATABASE sales");
        }
        try (Connection sales = DriverManager.getConnection(
                postgres.getJdbcUrl().replace("/demo", "/sales"), postgres.getUsername(), postgres.getPassword());
             Statement st = sales.createStatement()) {
            st.execute("CREATE TABLE invoices (id int PRIMARY KEY, amount numeric)");
        }
        try (Statement st = admin.createStatement()) {
            st.execute("SELECT count(*) FROM orders"); // stays this session's latest statement
        }
    }

    @AfterAll
    static void closeAdmin() throws Exception {
        admin.close();
    }

    @Autowired MockMvc mvc;
    @Autowired DatabaseRegistry registry;
    @Autowired JdbcTemplate jdbc;

    @Test
    void statusShowsDatabaseNameAndPool() throws Exception {
        mvc.perform(get("/api/status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.server.database").value("demo"))
                .andExpect(jsonPath("$.server.session_read_only").value("on"))
                .andExpect(jsonPath("$.pool.name").value("pgaas-pool"))
                .andExpect(jsonPath("$.pool.readOnly").value(true))
                .andExpect(jsonPath("$.pool.maximumPoolSize").value(10));
    }

    @Test
    void listEndpointsRespond() throws Exception {
        for (String path : new String[] {"/api/databases", "/api/activity", "/api/tables", "/api/settings"}) {
            mvc.perform(get(path)).andExpect(status().isOk());
        }
    }

    @Test
    void poolRefusesWrites() {
        assertThat(jdbc.queryForObject("SHOW transaction_read_only", String.class)).isEqualTo("on");
        assertThatThrownBy(() -> jdbc.execute("CREATE TABLE should_fail (id int)"))
                .hasMessageContaining("read-only transaction");
    }

    @Test
    void explorerListsTablesAndSchemas() throws Exception {
        mvc.perform(get("/api/explorer/tables"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].table", hasItem("orders")))
                .andExpect(jsonPath("$[?(@.table == 'customers')].columns").value(hasItem(2)));
        mvc.perform(get("/api/explorer/schemas"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.schema == 'public')].tables").value(hasItem(2)));
    }

    @Test
    void explorerShowsColumnsKeysAndIndexes() throws Exception {
        mvc.perform(get("/api/explorer/tables/public/orders"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.columns", hasSize(3)))
                .andExpect(jsonPath("$.columns[0].column").value("id"))
                .andExpect(jsonPath("$.columns[0].primary_key").value(true))
                .andExpect(jsonPath("$.columns[1].references").value("public.customers(id)"))
                .andExpect(jsonPath("$.columns[2].type").value("numeric(10,2)"))
                .andExpect(jsonPath("$.indexes[*].name", hasItem("orders_customer_idx")));
        mvc.perform(get("/api/explorer/tables/public/nope")).andExpect(status().isNotFound());
    }

    @Test
    void sessionsShowOtherClientsButNotPgaasItself() throws Exception {
        mvc.perform(get("/api/activity"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].query", hasItem("SELECT count(*) FROM orders")))
                .andExpect(jsonPath("$[*].application", not(hasItem("pgaas"))));
    }

    @Test
    void recentOperationsAreCappedAtFiveAndFilterByTable() throws Exception {
        mvc.perform(get("/api/explorer/operations"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(lessThanOrEqualTo(5))))
                .andExpect(jsonPath("$[*].detail", hasItem("SELECT count(*) FROM orders")));
        mvc.perform(get("/api/explorer/operations").param("schema", "public").param("table", "customers"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].kind", hasItem("analyze")))
                .andExpect(jsonPath("$[*].detail", not(hasItem("SELECT count(*) FROM orders"))));
        mvc.perform(get("/api/explorer/operations").param("table", "orders")).andExpect(status().isBadRequest());
    }

    @Value("${local.server.port}") int port;

    /** Against the real server, since MockMvc does not follow the "/" -> index.html forward. Needs the built UI; skipped on a fresh clone. */
    @Test
    void rootServesTheUiAndIsNeverCachedStale() throws Exception {
        Assumptions.assumeTrue(getClass().getResource("/static/index.html") != null, "UI not built");
        try (HttpClient http = HttpClient.newHttpClient()) {
            HttpResponse<String> res = http.send(
                    HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/")).build(),
                    HttpResponse.BodyHandlers.ofString());
            assertThat(res.statusCode()).isEqualTo(200);
            assertThat(res.body()).contains("<div id=\"root\">");
            assertThat(res.headers().firstValue("Cache-Control")).hasValue("no-cache");
            assertThat(res.headers().firstValue("Last-Modified")).isEmpty();
        }
    }

    @Test
    void dashboardListsEveryDatabase() throws Exception {
        mvc.perform(get("/api/dashboard"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.primary").value("demo"))
                .andExpect(jsonPath("$.server.databases").value(3))
                .andExpect(jsonPath("$.databases[*].name", hasItem("sales")))
                .andExpect(jsonPath("$.databases[?(@.name == 'sales')].accessible").value(hasItem(true)));
    }

    @Test
    void dbParameterSwitchesDatabase() throws Exception {
        mvc.perform(get("/api/status").param("db", "sales"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.server.database").value("sales"))
                .andExpect(jsonPath("$.server.session_read_only").value("on"))
                .andExpect(jsonPath("$.pool.name").value("pgaas-pool-sales"))
                .andExpect(jsonPath("$.pool.readOnly").value(true));
        mvc.perform(get("/api/explorer/tables").param("db", "sales"))
                .andExpect(jsonPath("$[*].table", hasItem("invoices")))
                .andExpect(jsonPath("$[*].table", not(hasItem("orders"))));
        mvc.perform(get("/api/explorer/tables/public/invoices").param("db", "sales"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.columns[0].column").value("id"));
        mvc.perform(get("/api/explorer/tables").param("db", "demo"))
                .andExpect(jsonPath("$[*].table", hasItem("orders")));
    }

    @Test
    void perDatabasePoolsRefuseWrites() {
        JdbcTemplate sales = registry.resolve("sales").jdbc();
        assertThatThrownBy(() -> sales.execute("CREATE TABLE should_fail (id int)"))
                .hasMessageContaining("read-only transaction");
    }

    @Test
    void unknownOrClosedDatabasesAreRefused() throws Exception {
        mvc.perform(get("/api/status").param("db", "nope")).andExpect(status().isNotFound());
        mvc.perform(get("/api/status").param("db", "template0")).andExpect(status().isNotFound());
        mvc.perform(get("/api/status").param("db", "demo?ssl=false")).andExpect(status().isNotFound());
    }
}
