# syntax=docker/dockerfile:1.7
ARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199
ARG NODE_IMAGE=node:22.16.0-bookworm-slim@sha256:048ed02c5fd52e86fda6fbd2f6a76cf0d4492fd6c6fee9e2c463ed5108da0e34

FROM ${PLAYWRIGHT_IMAGE} AS browser-build
ENV DEBIAN_FRONTEND=noninteractive TZ=UTC LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
WORKDIR /workspace
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/browser/package.json ./apps/browser/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY apps/worker/package.json ./apps/worker/package.json
COPY packages/database/package.json ./packages/database/package.json
COPY packages/monitoring/package.json ./packages/monitoring/package.json
COPY packages/shared-types/package.json ./packages/shared-types/package.json
COPY packages/storage/package.json ./packages/storage/package.json
COPY packages/visual-comparison/package.json ./packages/visual-comparison/package.json
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build --workspace @sitesentinel/database \
    && npm run build --workspace @sitesentinel/shared-types \
    && npm run build --workspace @sitesentinel/monitoring \
    && npm run build --workspace @sitesentinel/browser \
    && npm prune --omit=dev --no-audit --no-fund

FROM ${PLAYWRIGHT_IMAGE} AS browser-runtime
ENV NODE_ENV=production TZ=UTC LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
WORKDIR /workspace
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends iptables util-linux fonts-liberation fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/* \
    && fc-cache -f
COPY --from=browser-build --chown=1000:1000 /workspace/node_modules ./node_modules
COPY --from=browser-build --chown=1000:1000 /workspace/apps/browser/package.json ./apps/browser/package.json
COPY --from=browser-build --chown=1000:1000 /workspace/apps/browser/dist ./apps/browser/dist
COPY --from=browser-build --chown=1000:1000 /workspace/packages/database/package.json ./packages/database/package.json
COPY --from=browser-build --chown=1000:1000 /workspace/packages/database/dist ./packages/database/dist
COPY --from=browser-build --chown=1000:1000 /workspace/packages/monitoring/package.json ./packages/monitoring/package.json
COPY --from=browser-build --chown=1000:1000 /workspace/packages/monitoring/dist ./packages/monitoring/dist
COPY --from=browser-build --chown=1000:1000 /workspace/packages/monitoring/node_modules ./packages/monitoring/node_modules
COPY --from=browser-build --chown=1000:1000 /workspace/packages/shared-types/package.json ./packages/shared-types/package.json
COPY --from=browser-build --chown=1000:1000 /workspace/packages/shared-types/dist ./packages/shared-types/dist
COPY apps/browser/docker-entrypoint.sh /usr/local/bin/sitesentinel-browser-entrypoint
RUN chmod 0555 /usr/local/bin/sitesentinel-browser-entrypoint
USER root
ENTRYPOINT ["/usr/local/bin/sitesentinel-browser-entrypoint"]
CMD ["node", "/workspace/apps/browser/dist/main.js"]

FROM ${NODE_IMAGE} AS proxy-runtime
ENV NODE_ENV=production
WORKDIR /workspace
COPY --from=browser-build --chown=node:node /workspace/node_modules ./node_modules
COPY --from=browser-build --chown=node:node /workspace/apps/browser/package.json ./apps/browser/package.json
COPY --from=browser-build --chown=node:node /workspace/apps/browser/dist ./apps/browser/dist
COPY --from=browser-build --chown=node:node /workspace/packages/database/package.json ./packages/database/package.json
COPY --from=browser-build --chown=node:node /workspace/packages/database/dist ./packages/database/dist
COPY --from=browser-build --chown=node:node /workspace/packages/monitoring/package.json ./packages/monitoring/package.json
COPY --from=browser-build --chown=node:node /workspace/packages/monitoring/dist ./packages/monitoring/dist
COPY --from=browser-build --chown=node:node /workspace/packages/monitoring/node_modules ./packages/monitoring/node_modules
COPY --from=browser-build --chown=node:node /workspace/packages/shared-types/package.json ./packages/shared-types/package.json
COPY --from=browser-build --chown=node:node /workspace/packages/shared-types/dist ./packages/shared-types/dist
COPY --chown=node:node apps/browser/docker-proxy-entrypoint.sh /usr/local/bin/sitesentinel-proxy-entrypoint
RUN chmod 0555 /usr/local/bin/sitesentinel-proxy-entrypoint
USER node
ENTRYPOINT ["/usr/local/bin/sitesentinel-proxy-entrypoint"]
CMD ["node", "/workspace/apps/browser/dist/proxy-main.js"]
