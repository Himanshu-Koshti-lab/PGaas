package dev.pgaas.auth;

import dev.pgaas.metadata.MetadataDb;
import jakarta.annotation.PostConstruct;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.ObjectInputStream;
import java.io.ObjectOutputStream;
import org.springframework.security.oauth2.client.web.AuthorizationRequestRepository;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationRequest;
import org.springframework.security.oauth2.core.endpoint.OAuth2ParameterNames;
import org.springframework.stereotype.Component;

/**
 * "Sign in with Heimdall" requests on their way through Heimdall, in the metadata database instead of Spring's HTTP
 * session: PGaas runs more than one replica, and the browser may come back to another one. Keyed by the OAuth
 * {@code state} (random, single use); rows older than 10 minutes are dropped. The rows are written and read only
 * by PGaas itself, never from request data, so Java serialization is safe here.
 */
@Component
class DbAuthorizationRequests implements AuthorizationRequestRepository<OAuth2AuthorizationRequest> {
    private final MetadataDb db;

    DbAuthorizationRequests(MetadataDb db) {
        this.db = db;
    }

    @PostConstruct
    void initialize() {
        db.locked(UserStore.LOCK, jdbc -> jdbc.execute("""
                CREATE TABLE IF NOT EXISTS pgaas_oidc_requests (
                    state text PRIMARY KEY,
                    request bytea NOT NULL,
                    created_at timestamptz NOT NULL DEFAULT now()
                )"""));
    }

    @Override
    public OAuth2AuthorizationRequest loadAuthorizationRequest(HttpServletRequest request) {
        String state = request.getParameter(OAuth2ParameterNames.STATE);
        if (state == null) return null;
        var rows = db.jdbc().queryForList("""
                SELECT request FROM pgaas_oidc_requests
                WHERE state = ? AND created_at > now() - interval '10 minutes'""", byte[].class, state);
        return rows.isEmpty() ? null : read(rows.getFirst());
    }

    @Override
    public void saveAuthorizationRequest(OAuth2AuthorizationRequest authorizationRequest, HttpServletRequest request,
            HttpServletResponse response) {
        if (authorizationRequest == null) {
            removeAuthorizationRequest(request, response);
            return;
        }
        db.jdbc().update("DELETE FROM pgaas_oidc_requests WHERE created_at < now() - interval '10 minutes'");
        db.jdbc().update("INSERT INTO pgaas_oidc_requests (state, request) VALUES (?, ?)",
                authorizationRequest.getState(), write(authorizationRequest));
    }

    @Override
    public OAuth2AuthorizationRequest removeAuthorizationRequest(HttpServletRequest request,
            HttpServletResponse response) {
        OAuth2AuthorizationRequest found = loadAuthorizationRequest(request);
        if (found != null) {
            db.jdbc().update("DELETE FROM pgaas_oidc_requests WHERE state = ?", found.getState());
        }
        return found;
    }

    private static byte[] write(OAuth2AuthorizationRequest request) {
        var bytes = new ByteArrayOutputStream();
        try (var out = new ObjectOutputStream(bytes)) {
            out.writeObject(request);
        } catch (IOException e) {
            throw new IllegalStateException("Cannot store the sign-in request", e);
        }
        return bytes.toByteArray();
    }

    private static OAuth2AuthorizationRequest read(byte[] data) {
        try (var in = new ObjectInputStream(new ByteArrayInputStream(data))) {
            return (OAuth2AuthorizationRequest) in.readObject();
        } catch (IOException | ClassNotFoundException e) {
            return null; // from an older PGaas version: the sign-in just starts again
        }
    }
}
