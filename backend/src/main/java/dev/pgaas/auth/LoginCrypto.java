package dev.pgaas.auth;

import dev.pgaas.metadata.MetadataDb;
import jakarta.annotation.PostConstruct;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.spec.MGF1ParameterSpec;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Keeps passwords out of readable form between the browser and PGaas. The browser asks for a challenge
 * (RSA public key + single-use nonce), encrypts {@code nonce + "\n" + password} with RSA-OAEP/SHA-256 in Web
 * Crypto, and sends only the ciphertext. {@link #open} decrypts it and burns the nonce, so a captured request
 * cannot be replayed.
 *
 * PGaas runs several replicas without sticky sessions, so the key pair and the nonces live in the metadata
 * database: a challenge from one replica works on any other. Nonces are stored as SHA-256 only.
 */
@Service
public class LoginCrypto {
    static final int NONCE_SECONDS = 60;
    private static final OAEPParameterSpec OAEP =
            new OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA256, PSource.PSpecified.DEFAULT);
    private static final SecureRandom RANDOM = new SecureRandom();

    private final MetadataDb db;
    private PrivateKey privateKey;
    private String publicKey;

    public LoginCrypto(MetadataDb db) {
        this.db = db;
    }

    @PostConstruct
    void initialize() {
        db.locked(MetadataDb.SCHEMA_LOCK, jdbc -> {
            jdbc.execute("""
                    CREATE TABLE IF NOT EXISTS pgaas_login_key (
                        id int PRIMARY KEY CHECK (id = 1),
                        private_key bytea NOT NULL,
                        public_key bytea NOT NULL,
                        created_at timestamptz NOT NULL DEFAULT now()
                    )""");
            jdbc.execute("""
                    CREATE TABLE IF NOT EXISTS pgaas_login_nonces (
                        nonce_hash bytea PRIMARY KEY,
                        expires_at timestamptz NOT NULL
                    )""");
            if (jdbc.queryForList("SELECT 1 FROM pgaas_login_key", Integer.class).isEmpty()) {
                try {
                    var generator = KeyPairGenerator.getInstance("RSA");
                    generator.initialize(2048);
                    var pair = generator.generateKeyPair();
                    jdbc.update("INSERT INTO pgaas_login_key (id, private_key, public_key) VALUES (1, ?, ?)",
                            pair.getPrivate().getEncoded(), pair.getPublic().getEncoded());
                } catch (NoSuchAlgorithmException e) {
                    throw new IllegalStateException(e);
                }
            }
        });
        Map<String, Object> row = db.jdbc().queryForMap("SELECT private_key, public_key FROM pgaas_login_key WHERE id = 1");
        try {
            privateKey = KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec((byte[]) row.get("private_key")));
        } catch (Exception e) {
            throw new IllegalStateException("Cannot read the login key from pgaas_login_key", e);
        }
        publicKey = Base64.getEncoder().encodeToString((byte[]) row.get("public_key"));
    }

    public record Challenge(String publicKey, String nonce, String algorithm, int expiresInSeconds) {}

    /** A fresh nonce, valid once for {@value #NONCE_SECONDS} seconds, with the public key to encrypt under. */
    public Challenge challenge() {
        byte[] bytes = new byte[24];
        RANDOM.nextBytes(bytes);
        String nonce = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        db.jdbc().update("DELETE FROM pgaas_login_nonces WHERE expires_at < now()");
        db.jdbc().update("INSERT INTO pgaas_login_nonces (nonce_hash, expires_at) VALUES (?, now() + interval '%d seconds')"
                .formatted(NONCE_SECONDS), sha256(nonce));
        return new Challenge(publicKey, nonce, "RSA-OAEP-256", NONCE_SECONDS);
    }

    /**
     * The passwords inside these ciphertexts, which must all carry the same unexpired nonce. The nonce is used up
     * here, so the same request cannot be sent twice. Bad or missing input: 400.
     */
    public List<String> open(String... ciphertexts) {
        String nonce = null;
        String[] passwords = new String[ciphertexts.length];
        for (int i = 0; i < ciphertexts.length; i++) {
            String[] parts = decrypt(ciphertexts[i]);
            if (nonce == null) nonce = parts[0];
            else if (!MessageDigest.isEqual(nonce.getBytes(StandardCharsets.UTF_8), parts[0].getBytes(StandardCharsets.UTF_8))) {
                throw bad("The encrypted passwords do not belong to the same challenge");
            }
            passwords[i] = parts[1];
        }
        int used = db.jdbc().update("DELETE FROM pgaas_login_nonces WHERE nonce_hash = ? AND expires_at >= now()", sha256(nonce));
        if (used == 0) throw bad("The sign-in challenge expired or was already used: try again");
        return List.of(passwords);
    }

    private String[] decrypt(String ciphertext) {
        if (ciphertext == null || ciphertext.isBlank()) throw bad("Missing encrypted password");
        try {
            Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPPadding");
            cipher.init(Cipher.DECRYPT_MODE, privateKey, OAEP);
            String plain = new String(cipher.doFinal(Base64.getDecoder().decode(ciphertext)), StandardCharsets.UTF_8);
            int newline = plain.indexOf('\n');
            if (newline < 1) throw bad("Malformed encrypted password");
            return new String[] {plain.substring(0, newline), plain.substring(newline + 1)};
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            throw bad("Cannot decrypt the password: reload the page and try again");
        }
    }

    private static byte[] sha256(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
