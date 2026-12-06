package dev.pgaas.registry;

import dev.pgaas.metadata.MetadataDb;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.env.Environment;
import org.springframework.dao.DataAccessException;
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
 *
 * Every good read is also saved in the metadata database (pgaas_registry_copy, one row per source). When the
 * source cannot be read and this replica has no list yet, for example PGaas starting while GitHub is down, it
 * uses that saved copy at once instead of refusing every app; the next good read replaces it.
 *
 * <p>One file lists every environment, and each environment has its own PGaas. pgaas.registry.environments
 * (for example "qa") makes this PGaas serve only those entries; the others belong to another PGaas and are left
 * out without being reported as problems. Empty: every entry.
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

    /**
     * problems: one line per skipped entry; error: why the last read failed (the entries are then older);
     * fromCopy: the entries come from the copy saved in the database, read from the source at loadedAt.
     */
    public record Snapshot(String source, List<Entry> entries, List<String> problems, Instant loadedAt,
                           Instant checkedAt, String error, boolean fromCopy) {}

    record File(List<Entry> databases) {}

    private record Parsed(List<Entry> entries, List<String> problems) {}

    private record Copy(String content, Instant readAt) {}

    private final String source;
    private final List<String> environments;
    /** The environments this PGaas serves; empty = all. */
    private final List<String> serves;
    private final JsonMapper json;
    private final MetadataDb db;
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NORMAL).build();
    private volatile Snapshot snapshot;

    public RegistryService(Environment env, JsonMapper json, MetadataDb db) {
        this.source = env.getProperty("pgaas.registry.source", "file:../registry/databases.json");
        this.environments = List.of(env.getProperty("pgaas.provisioning.environments", "dev,qa,stage,prod")
                .split("\\s*,\\s*"));
        this.serves = java.util.Arrays.stream(env.getProperty("pgaas.registry.environments", "").split(","))
                .map(String::trim).filter(s -> !s.isEmpty()).toList();
        this.json = json;
        this.db = db;
        this.snapshot = new Snapshot(source, List.of(), List.of(), null, null, "not read yet", false);
        db.locked(MetadataDb.SCHEMA_LOCK, jdbc -> jdbc.execute("""
                CREATE TABLE IF NOT EXISTS pgaas_registry_copy (
                    source text PRIMARY KEY,
                    content text NOT NULL,
                    read_at timestamptz NOT NULL
                )"""));
    }

    public Snapshot snapshot() {
        return snapshot;
    }

    /** The environments this PGaas serves (pgaas.registry.environments); empty = all. */
    public List<String> serves() {
        return serves;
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
            String content = read();
            Parsed parsed = parse(content);
            snapshot = new Snapshot(source, parsed.entries(), parsed.problems(), now, now, null, false);
            save(content, now);
        } catch (IOException | JacksonException | IllegalArgumentException e) {
            // Some failures, such as a refused connection, carry no message.
            String error = e instanceof NoSuchFileException ? "file not found"
                    : e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            if (!error.equals(previous.error())) log.warn("Registry {} not read: {}", source, error);
            snapshot = previous.loadedAt() == null
                    ? fromCopy(now, error)
                    : new Snapshot(source, previous.entries(), previous.problems(), previous.loadedAt(), now, error,
                            previous.fromCopy());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return snapshot;
    }

    private Parsed parse(String content) {
        File file = json.readValue(content, File.class);
        List<Entry> entries = new ArrayList<>();
        List<String> problems = new ArrayList<>();
        var seen = new HashSet<String>();
        for (Entry e : file.databases() == null ? List.<Entry>of() : file.databases()) {
            String problem = check(e);
            if (problem == null && !seen.add(e.app() + "/" + e.env())) problem = "listed twice";
            if (problem != null) {
                problems.add((e == null ? "?" : e.app() + "/" + e.env()) + ": " + problem);
            } else if (serves.isEmpty() || serves.contains(e.env())) {
                entries.add(e);
            }
        }
        return new Parsed(List.copyOf(entries), List.copyOf(problems));
    }

    /** Keeps the last good read, so a restart while the source is down still knows the apps. */
    private void save(String content, Instant readAt) {
        try {
            db.jdbc().update("""
                    INSERT INTO pgaas_registry_copy (source, content, read_at) VALUES (?, ?, ?)
                    ON CONFLICT (source) DO UPDATE SET content = excluded.content, read_at = excluded.read_at""",
                    source, content, Timestamp.from(readAt));
        } catch (DataAccessException e) {
            log.warn("Registry copy not saved: {}", e.getMostSpecificCause().getMessage());
        }
    }

    /** The source cannot be read and nothing is loaded yet: the saved copy, if there is one. */
    private Snapshot fromCopy(Instant now, String error) {
        try {
            var copy = db.jdbc().query("SELECT content, read_at FROM pgaas_registry_copy WHERE source = ?",
                    (rs, i) -> new Copy(rs.getString(1), rs.getObject(2, OffsetDateTime.class).toInstant()),
                    source).stream().findFirst();
            if (copy.isPresent()) {
                Parsed parsed = parse(copy.get().content());
                log.warn("Registry {} not read; using the copy saved in the database, read at {}",
                        source, copy.get().readAt());
                return new Snapshot(source, parsed.entries(), parsed.problems(), copy.get().readAt(), now, error, true);
            }
        } catch (DataAccessException | JacksonException e) {
            log.warn("Registry copy not read: {}", e.getMessage());
        }
        return new Snapshot(source, List.of(), List.of(), null, now, error, false);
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
