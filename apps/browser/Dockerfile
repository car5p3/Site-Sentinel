FROM mcr.microsoft.com/playwright:v1.66.1-noble

ENV DEBIAN_FRONTEND=noninteractive \
    TZ=UTC \
    LANG=en_US.UTF-8 \
    LC_ALL=en_US.UTF-8

RUN apt-get update \
    && apt-get install -y --no-install-recommends iptables util-linux fonts-liberation fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/* \
    && fc-cache -f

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

RUN npm ci

COPY . .

RUN npm run build --workspace @sitesentinel/monitoring \
    && npm run build --workspace @sitesentinel/browser

# A host typecheck may copy a no-emit incremental build record into the
# context. Remove it and emit runtime JavaScript for the shared validator.
RUN rm -f packages/monitoring/tsconfig.tsbuildinfo \
    && npm run build --workspace @sitesentinel/monitoring

ENV NODE_ENV=production

COPY apps/browser/docker-entrypoint.sh /usr/local/bin/sitesentinel-browser-entrypoint
RUN chmod 0555 /usr/local/bin/sitesentinel-browser-entrypoint

USER root
ENTRYPOINT ["/usr/local/bin/sitesentinel-browser-entrypoint"]
CMD ["node", "/workspace/apps/browser/dist/main.js"]
