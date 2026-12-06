# syntax=docker/dockerfile:1
# PGaas: one image, the Spring Boot backend serving the API and the built React UI on PGAAS_PORT (default 8090).
#   docker build -t pgaas:0.15.0 .
# Configuration comes from environment variables (see README); extra servers with their passwords
# come from a mounted file at PGAAS_SERVERS_FILE (default /config/pgaas-servers.yml, optional).

# ---- UI: Vite writes into backend/src/main/resources/static ----
FROM node:24-alpine AS ui
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY frontend ./
RUN npm run build

# ---- backend jar (tests need Docker for Testcontainers; run them in CI, not here) ----
FROM eclipse-temurin:25-jdk AS backend
WORKDIR /src/backend
COPY backend/mvnw ./
COPY backend/.mvn ./.mvn
COPY backend/pom.xml ./
RUN --mount=type=cache,target=/root/.m2 chmod +x mvnw && ./mvnw -B -q dependency:go-offline
COPY backend/src ./src
COPY --from=ui /src/backend/src/main/resources/static ./src/main/resources/static
RUN --mount=type=cache,target=/root/.m2 ./mvnw -B -q -DskipTests package \
 && cp target/pgaas-*.jar /app.jar \
 && mkdir /layers && cd /layers && java -Djarmode=tools -jar /app.jar extract --layers --launcher --destination .

# ---- runtime ----
FROM eclipse-temurin:25-jre
RUN groupadd --system --gid 10001 pgaas \
 && useradd --system --uid 10001 --gid pgaas --home-dir /app --shell /usr/sbin/nologin pgaas \
 && mkdir -p /config
WORKDIR /app
# Layered jar: dependencies change less often than the app, so they get their own image layers.
COPY --from=backend /layers/dependencies/ ./
COPY --from=backend /layers/spring-boot-loader/ ./
COPY --from=backend /layers/snapshot-dependencies/ ./
COPY --from=backend /layers/application/ ./
# JVM: heap at most 60% of the memory limit; the serial GC and the C1 compiler only (TieredStopAtLevel=1)
# suit a small, mostly idle service: far less memory and a faster start. Small thread stacks (-Xss512k).
ENV PGAAS_PORT=8090 \
    PGAAS_SERVERS_FILE=/config/pgaas-servers.yml \
    MANAGEMENT_ENDPOINT_HEALTH_PROBES_ENABLED=true \
    JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=60 -XX:+ExitOnOutOfMemoryError -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -Xss512k"
# Numeric UID so Kubernetes runAsNonRoot can verify it.
USER 10001
EXPOSE 8090
# No HEALTHCHECK: the JRE image has no curl/wget, and Kubernetes uses its own probes:
#   liveness /actuator/health/liveness, readiness /actuator/health/readiness
ENTRYPOINT ["java", "org.springframework.boot.loader.launch.JarLauncher"]
