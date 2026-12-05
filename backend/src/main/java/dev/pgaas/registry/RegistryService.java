package dev.pgaas.registry;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.env.Environment;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/**
 * The registry: registry/databases.json in the PGaas repo, the list of apps that may ask PGaas for a
 * database. An entry is added by pull request; once merged, PGaas sees it at the next poll. It is the
 * access list too: credentials only ever go to the url of the app's entry.
 *
 * <pre>{"databases": [{"app": "orders", "env": "dev", "url": "http://orders.orders.svc.cluster.local:8080"}]}</pre>
 *
 * Each replica polls on its own. A file that cannot be read or parsed keeps the last good list; bad
 * entries are skipped and reported, the rest still count.
 */
@Service
@ConditionalOnProperty(name = "pgaas.provisioning.enabled", havingValue = "true")
public class RegistryService {
    private static final Logger log = LoggerFactory.getLogger(RegistryService.class);

    /** Same rule as names typed in the UI: lowercase words joined by '-'. */
    public static final String APP = "[a-z][a-z0-9]*(-[a-z0-9]+)*";
    /** The &lt;logged-user&gt; part of registry database names. */
    public static final String OWNER = "host-request";

    public record Entry(String app, String env, String url) {
        /** Where the credentials are POSTed. */
        public String deliveryUrl() {
            return url.replaceAll("/+$", "") + "/pgaas/credentials";
        }
    }

    /** problems: one line per skipped entry; error: why the last read failed (the entries are then older). */
    public record Snapshot(String source, List<Entry> entries, List<String> problems, Instant loadedAt,
                           Instant checkedAt, String error) {}

    record File(List<Entry> databases) {}

    private final String source;
    private final List<String> environments;
    private final JsonMapper json;
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NORMAL).build();
    private volatile Snapshot snapshot;

    public RegistryService(Environment env, JsonMapper json) {
        this.source = env.getProperty("pgaas.registry.source", "file:../registry/databases.json");
        this.environments = List.of(env.getProperty("pgaas.provisioning.environments", "dev,qa,stage,prod")
                .split("\\s*,\\s*"));
        this.json = json;
        this.snapshot = new Snapshot(source, List.of(), List.of(), null, null, "not read yet");
    }

    public Snapshot snapshot() {
        return snapshot;
    }

    /** False until the registry has been read once. Until then, "not listed" means "not known yet". */
    public boolean loaded() {
        return snapshot.loadedAt() != null;
    }

    public Optional<Entry> find(String app, String env) {
        return snapshot.entries().stream().filter(e -> e.app().equals(app) && e.env().equals(env)).findFirst();
    }

    @Scheduled(initialDelay = 0, fixedDelayString = "#{${pgaas.registry.poll-seconds:120} * 1000}")
    public Snapshot reload() {
        Instant now = Instant.now();
        Snapshot previous = snapshot;
        try {
            File file = json.readValue(read(), File.class);
            List<Entry> entries = new ArrayList<>();
            List<String> problems = new ArrayList<>();
            var seen = new HashSet<String>();
            for (Entry e : file.databases() == null ? List.<Entry>of() : file.databases()) {
                String problem = check(e);
                if (problem == null && !seen.add(e.app() + "/" + e.env())) problem = "listed twice";
                if (problem != null) {
                    problems.add((e == null ? "?" : e.app() + "/" + e.env()) + ": " + problem);
                } else {
                    entries.add(e);
                }
            }
            snapshot = new Snapshot(source, List.copyOf(entries), List.copyOf(problems), now, now, null);
        } catch (IOException | JacksonException | IllegalArgumentException e) {
            String error = e instanceof NoSuchFileException ? "file not found" : e.getMessage();
            if (!error.equals(previous.error())) log.warn("Registry {} not read: {}", source, error);
            snapshot = new Snapshot(source, previous.entries(), previous.problems(), previous.loadedAt(), now, error);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return snapshot;
    }

    private String check(Entry e) {
        if (e == null) return "empty entry";
        if (e.app() == null || !e.app().matches(APP) || e.app().length() > 30) {
            return "app: lowercase letters and digits, words joined by '-', up to 30 characters";
        }
        if (e.env() == null || !environments.contains(e.env())) return "env must be one of " + String.join(", ", environments);
        String name = e.app() + "-" + e.env() + "-" + OWNER + "-db";
        if (name.length() > 63) return name + " is longer than 63 characters";
        URI url;
        try {
            url = e.url() == null ? null : URI.create(e.url());
        } catch (IllegalArgumentException bad) {
            url = null;
        }
        if (url == null || !("http".equals(url.getScheme()) || "https".equals(url.getScheme()))
                || url.getHost() == null || url.getUserInfo() != null || url.getQuery() != null || url.getFragment() != null) {
            return "url must be an http(s) address of the app, without user, query or fragment";
        }
        return null;
    }

    private String read() throws IOException, InterruptedException {
        if (source.startsWith("http://") || source.startsWith("https://")) {
            var response = http.send(HttpRequest.newBuilder(URI.create(source)).timeout(Duration.ofSeconds(10))
                    .header("Cache-Control", "no-cache").GET().build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) throw new IOException("HTTP " + response.statusCode() + " from " + source);
            return response.body();
        }
        String path = source.startsWith("file:") ? source.substring("file:".length()) : source;
        return Files.readString(Path.of(path), StandardCharsets.UTF_8);
    }
}
