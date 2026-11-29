package dev.pgaas;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers
class PgaasApplicationTests {

    @Container
    @ServiceConnection
    static PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:17-alpine").withDatabaseName("demo");

    @Autowired MockMvc mvc;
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
}
