# syntax=docker/dockerfile:1
FROM caddy:2.10.2-alpine@sha256:4c6e91c6ed0e2fa03efd5b44747b625fec79bc9cd06ac5235a779726618e530d

# Caddy only needs write access to its mounted state directories. Keep those
# directories writable by the runtime UID when Compose creates new volumes.
RUN addgroup -g 1000 -S caddy \
    && adduser -u 1000 -S -D -H -G caddy caddy \
    && mkdir -p /data /config \
    && chown -R 1000:1000 /data /config

USER 1000:1000
