package dev.pgaas.auth;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.jayway.jsonpath.JsonPath;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.spec.MGF1ParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;
import org.springframework.test.web.servlet.MockMvc;

/** What the browser does before sending a password: fetch a challenge and encrypt nonce + "\n" + password. */
final class Sealed {
    private Sealed() {}

    /** One ciphertext per password, all under the same fresh nonce. */
    static String[] seal(MockMvc mvc, String... passwords) throws Exception {
        String body = mvc.perform(get("/api/auth/challenge")).andReturn().getResponse().getContentAsString();
        String nonce = JsonPath.read(body, "$.nonce");
        byte[] spki = Base64.getDecoder().decode((String) JsonPath.read(body, "$.publicKey"));
        var key = KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(spki));
        Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key,
                new OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA256, PSource.PSpecified.DEFAULT));
        String[] sealed = new String[passwords.length];
        for (int i = 0; i < passwords.length; i++) {
            sealed[i] = Base64.getEncoder().encodeToString(
                    cipher.doFinal((nonce + "\n" + passwords[i]).getBytes(StandardCharsets.UTF_8)));
        }
        return sealed;
    }
}
