# Registry: get a PostgreSQL database for your app

`databases.json` lists the apps that may ask PGaas for a database. It is also the access list:
PGaas sends an app's credentials only to the `url` written here.

> **Running in Kubernetes?** Use [pgaas-agent](../agent/README.md): it does steps 2 and 3 below for you and
> puts the credentials in a Secret your app reads as environment variables. Then `url` is the agent's Service.
> The whole flow, with diagrams: [docs/database-setup.md](../docs/database-setup.md).

## 1. Add your app by pull request

```json
{
  "databases": [
    { "app": "orders", "env": "dev", "url": "http://orders.product-dev.svc.cluster.local:8080" }
  ]
}
```

| Field | Rule |
|---|---|
| `app` | lowercase letters and digits, words joined by `-`, up to 30 characters |
| `env` | one of `dev`, `qa`, `stage`, `prod` |
| `url` | your app's own address, `http(s)://host[:port][/path]`, reachable from PGaas |

Your database will be called `<app>-<env>-host-request-db` (here `orders-dev-host-request-db`),
and its owner login has the same name. One entry per app and environment.

After the PR is merged, PGaas picks it up within 2 minutes. Then ask a PGaas admin for your
**app token** (Registry → issue token). Keep it in a Secret.

![The Registry screen in PGaas](../docs/screenshots/registry.png)

## 2. Ask for the database

```bash
curl -X POST -H "Authorization: Bearer $PGAAS_TOKEN" \
  http://pgaas.infra-dev.svc.cluster.local:8090/api/v1/databases/orders/dev
# 202 {"database":"orders-dev-host-request-db","status":"Provisioning","delivery":"Pending",
#      "sendsTo":"http://orders.product-dev.svc.cluster.local:8080/pgaas/credentials"}
```

The answer never contains the password. PGaas creates the database if needed and then POSTs the
credentials to `<url>/pgaas/credentials`. Asking again sends them again. `GET` on the same address
shows the status (`Ready` / `Delivered`).

## 3. Receive the credentials

PGaas sends:

```http
POST /pgaas/credentials
Content-Type: application/json
X-PGaas-Timestamp: 1764921600
X-PGaas-Signature: sha256=<hex>

{"app":"orders","env":"dev","database":"orders-dev-host-request-db","username":"orders-dev-host-request-db",
 "password":"…","endpoint":"postgres.infra-dev.svc.cluster.local:5432",
 "jdbcUrl":"jdbc:postgresql://postgres.infra-dev.svc.cluster.local:5432/orders-dev-host-request-db"}
```

Check the signature before you trust the message: `HMAC-SHA256(key = SHA-256(your token), message = timestamp + "." + body)`,
and refuse timestamps older than 5 minutes. Answer `2xx` once you have stored the credentials;
anything else makes PGaas retry (after 10 s, doubling up to 10 minutes, 10 tries).

Spring Boot:

```java
@PostMapping("/pgaas/credentials")
ResponseEntity<Void> credentials(@RequestHeader("X-PGaas-Timestamp") String ts,
                                 @RequestHeader("X-PGaas-Signature") String sig,
                                 @RequestBody String body) throws Exception {
    byte[] key = MessageDigest.getInstance("SHA-256").digest(token.getBytes(UTF_8));
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(key, "HmacSHA256"));
    String expected = "sha256=" + HexFormat.of().formatHex(mac.doFinal((ts + "." + body).getBytes(UTF_8)));
    if (!MessageDigest.isEqual(expected.getBytes(UTF_8), sig.getBytes(UTF_8))
            || Math.abs(Instant.now().getEpochSecond() - Long.parseLong(ts)) > 300) {
        return ResponseEntity.status(401).build();
    }
    // store the credentials (e.g. in Vault or a Secret) and (re)connect
    return ResponseEntity.noContent().build();
}
```

Node.js (Express):

```js
app.post('/pgaas/credentials', express.text({ type: 'application/json' }), (req, res) => {
  const key = crypto.createHash('sha256').update(process.env.PGAAS_TOKEN).digest()
  const ts = req.get('X-PGaas-Timestamp')
  const expected = 'sha256=' + crypto.createHmac('sha256', key).update(`${ts}.${req.body}`).digest('hex')
  const sig = req.get('X-PGaas-Signature') ?? ''
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
      || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return res.sendStatus(401)
  const creds = JSON.parse(req.body) // store them and (re)connect
  res.sendStatus(204)
})
```

Removing your entry stops new requests and deliveries; it does not drop the database. To empty or drop
it, ask a PGaas admin to **wipe** or **delete** it (Managed databases). After a delete, asking again gives
you a new, empty database with the same name and password.
