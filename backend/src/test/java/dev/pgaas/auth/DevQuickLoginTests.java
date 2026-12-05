package dev.pgaas.auth;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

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

/** PGAAS_DEV_QUICK_LOGIN=true: the first admin is offered on the login page while its seed password still works. */
@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers
class DevQuickLoginTests {
    static final String SEED = "seed-admin-password";

    @Container
    @ServiceConnection
    static PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:17-alpine");

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry r) {
        r.add("pgaas.metadata.url", postgres::getJdbcUrl);
        r.add("pgaas.metadata.username", postgres::getUsername);
        r.add("pgaas.metadata.password", postgres::getPassword);
        r.add("pgaas.auth.admin-username", () -> "root");
        r.add("pgaas.auth.admin-password", () -> SEED);
        r.add("pgaas.auth.dev-quick-login", () -> "true");
    }

    @Autowired MockMvc mvc;

    @Test
    void listsTheFirstAdminUntilItsPasswordChanges() throws Exception {
        mvc.perform(get("/api/auth/dev-accounts")).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].username").value("root"))
                .andExpect(jsonPath("$[0].role").value("admin"))
                .andExpect(jsonPath("$[0].password").value(SEED));

        Cookie session = login("root", SEED);
        mvc.perform(withCsrf(post("/api/auth/password")).cookie(session).contentType("application/json")
                .content(change(SEED, "a-brand-new-password")))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/auth/dev-accounts")).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));

        Cookie again = login("root", "a-brand-new-password");
        mvc.perform(withCsrf(post("/api/auth/password")).cookie(again).contentType("application/json")
                .content(change("a-brand-new-password", SEED)))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/auth/dev-accounts")).andExpect(jsonPath("$[0].username").value("root"));
    }

    private Cookie login(String username, String password) throws Exception {
        return mvc.perform(withCsrf(post("/api/auth/login")).contentType("application/json")
                        .content("{\"username\":\"" + username + "\",\"credential\":\"" + Sealed.seal(mvc, password)[0] + "\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getCookie("PGAAS_SESSION");
    }

    private String change(String current, String next) throws Exception {
        String[] sealed = Sealed.seal(mvc, current, next);
        return "{\"current\":\"" + sealed[0] + "\",\"next\":\"" + sealed[1] + "\"}";
    }

    private MockHttpServletRequestBuilder withCsrf(MockHttpServletRequestBuilder request) throws Exception {
        Cookie token = mvc.perform(get("/api/auth/csrf")).andReturn().getResponse().getCookie("XSRF-TOKEN");
        return request.cookie(token).header("X-XSRF-TOKEN", token.getValue());
    }
}
