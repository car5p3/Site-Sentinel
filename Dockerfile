# syntax=docker/dockerfile:1.7
ARG NODE_IMAGE=node:22.16.0-bookworm-slim@sha256:048ed02c5fd52e86fda6fbd2f6a76cf0d4492fd6c6fee9e2c463ed5108da0e34

FROM ${NODE_IMAGE} AS build
ENV npm_config_fund=false npm_config_audit=false NEXT_TELEMETRY_DISABLED=1
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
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

ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
RUN npm run build

FROM build AS production-dependencies
RUN npm prune --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE} AS api-runtime
ENV NODE_ENV=production API_HOST=0.0.0.0 API_PORT=4000
WORKDIR /workspace
COPY --from=production-dependencies --chown=node:node /workspace/node_modules ./node_modules
COPY --from=build --chown=node:node /workspace/apps/api/package.json ./apps/api/package.json
COPY --from=build --chown=node:node /workspace/apps/api/dist ./apps/api/dist
COPY --from=build --chown=node:node /workspace/packages/database/package.json ./packages/database/package.json
COPY --from=build --chown=node:node /workspace/packages/database/dist ./packages/database/dist
COPY --from=build --chown=node:node /workspace/packages/monitoring/package.json ./packages/monitoring/package.json
COPY --from=build --chown=node:node /workspace/packages/monitoring/dist ./packages/monitoring/dist
COPY --from=production-dependencies --chown=node:node /workspace/packages/monitoring/node_modules ./packages/monitoring/node_modules
COPY --from=build --chown=node:node /workspace/packages/shared-types/package.json ./packages/shared-types/package.json
COPY --from=build --chown=node:node /workspace/packages/shared-types/dist ./packages/shared-types/dist
COPY --from=build --chown=node:node /workspace/packages/storage/package.json ./packages/storage/package.json
COPY --from=build --chown=node:node /workspace/packages/storage/dist ./packages/storage/dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=45s --retries=5 CMD ["node", "-e", "fetch('http://127.0.0.1:4000/api/v1/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "apps/api/dist/main.js"]

FROM ${NODE_IMAGE} AS worker-runtime
ENV NODE_ENV=production
WORKDIR /workspace
COPY --from=production-dependencies --chown=node:node /workspace/node_modules ./node_modules
COPY --from=build --chown=node:node /workspace/apps/worker/package.json ./apps/worker/package.json
COPY --from=build --chown=node:node /workspace/apps/worker/dist ./apps/worker/dist
COPY --from=build --chown=node:node /workspace/packages/database/package.json ./packages/database/package.json
COPY --from=build --chown=node:node /workspace/packages/database/dist ./packages/database/dist
COPY --from=build --chown=node:node /workspace/packages/monitoring/package.json ./packages/monitoring/package.json
COPY --from=build --chown=node:node /workspace/packages/monitoring/dist ./packages/monitoring/dist
COPY --from=production-dependencies --chown=node:node /workspace/packages/monitoring/node_modules ./packages/monitoring/node_modules
COPY --from=build --chown=node:node /workspace/packages/shared-types/package.json ./packages/shared-types/package.json
COPY --from=build --chown=node:node /workspace/packages/shared-types/dist ./packages/shared-types/dist
COPY --from=build --chown=node:node /workspace/packages/visual-comparison/package.json ./packages/visual-comparison/package.json
COPY --from=build --chown=node:node /workspace/packages/visual-comparison/dist ./packages/visual-comparison/dist
COPY --from=production-dependencies --chown=node:node /workspace/packages/visual-comparison/node_modules ./packages/visual-comparison/node_modules
COPY --from=build --chown=node:node /workspace/scripts/production/worker-healthcheck.cjs ./scripts/production/worker-healthcheck.cjs
USER node
HEALTHCHECK --interval=20s --timeout=5s --start-period=60s --retries=3 CMD ["node", "scripts/production/worker-healthcheck.cjs"]
CMD ["node", "apps/worker/dist/main.js"]

FROM ${NODE_IMAGE} AS web-runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /workspace
COPY --from=production-dependencies --chown=node:node /workspace/node_modules ./node_modules
COPY --from=build --chown=node:node /workspace/apps/web/package.json ./apps/web/package.json
COPY --from=build --chown=node:node /workspace/apps/web/.next ./apps/web/.next
COPY --from=build --chown=node:node /workspace/packages/shared-types/package.json ./packages/shared-types/package.json
COPY --from=build --chown=node:node /workspace/packages/shared-types/dist ./packages/shared-types/dist
RUN mkdir -p /workspace/apps/web/public \
    && printf '%s\n' 'export default { transpilePackages: ["@sitesentinel/shared-types"] };' > /workspace/apps/web/next.config.mjs \
    && chown -R node:node /workspace/apps/web
WORKDIR /workspace/apps/web
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=45s --retries=5 CMD ["node", "-e", "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"]
CMD ["../../node_modules/.bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]

FROM ${NODE_IMAGE} AS backup-runtime
ENV NODE_ENV=production
WORKDIR /workspace
COPY --from=production-dependencies --chown=node:node /workspace/node_modules ./node_modules
COPY --from=build --chown=node:node /workspace/apps/api/package.json ./apps/api/package.json
COPY --from=build --chown=node:node /workspace/packages/database/package.json ./packages/database/package.json
COPY --from=build --chown=node:node /workspace/packages/database/dist ./packages/database/dist
COPY --from=build --chown=node:node /workspace/packages/monitoring/package.json ./packages/monitoring/package.json
COPY --from=build --chown=node:node /workspace/packages/monitoring/dist ./packages/monitoring/dist
COPY --from=production-dependencies --chown=node:node /workspace/packages/monitoring/node_modules ./packages/monitoring/node_modules
COPY --from=build --chown=node:node /workspace/packages/shared-types/package.json ./packages/shared-types/package.json
COPY --from=build --chown=node:node /workspace/packages/shared-types/dist ./packages/shared-types/dist
COPY --from=build --chown=node:node /workspace/packages/storage/package.json ./packages/storage/package.json
COPY --from=build --chown=node:node /workspace/packages/storage/dist ./packages/storage/dist
COPY --chown=node:node scripts/backup-objects.mjs ./scripts/backup-objects.mjs
COPY --chown=node:node scripts/production/restore-objects.mjs ./scripts/production/restore-objects.mjs
COPY --chown=node:node scripts/production/initialize-storage.mjs ./scripts/production/initialize-storage.mjs
USER node
ENTRYPOINT ["node", "/workspace/scripts/backup-objects.mjs"]

FROM node:22.16.0-bookworm-slim@sha256:048ed02c5fd52e86fda6fbd2f6a76cf0d4492fd6c6fee9e2c463ed5108da0e34 AS migrate-runtime
ENV NODE_ENV=production npm_config_fund=false npm_config_audit=false
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/prisma
COPY packages/database/migration-runtime/package.json ./package.json
COPY packages/database/migration-runtime/package-lock.json ./package-lock.json
RUN npm ci --omit=dev --no-audit --no-fund
WORKDIR /workspace/packages/database
RUN mkdir -p ./node_modules \
    && ln -s /opt/prisma/node_modules/prisma ./node_modules/prisma \
    && ln -s /opt/prisma/node_modules/dotenv ./node_modules/dotenv
COPY packages/database/prisma ./prisma
COPY packages/database/prisma.config.ts ./prisma.config.ts
USER node
CMD ["node", "/opt/prisma/node_modules/prisma/build/index.js", "migrate", "deploy", "--config", "/workspace/packages/database/prisma.config.ts"]
