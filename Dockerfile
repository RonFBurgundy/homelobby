# Multi-stage hardened build for Home Lobby
FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS builder

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable \
    && corepack prepare pnpm@12.16.1 --activate

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY frontend/package.json ./frontend/

RUN pnpm install --frozen-lockfile

COPY shared ./shared
COPY server ./server
COPY frontend ./frontend

RUN pnpm build \
    && pnpm --filter @homelobby/server deploy --prod --legacy /prod/server

FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS runtime

ENV NODE_ENV=production \
    PORT=3001 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    TMPDIR=/tmp \
    FRONTEND_DIST_DIR=/app/frontend/dist

WORKDIR /app

RUN mkdir -p /data && chown -R node:node /app /data

COPY --from=builder --chown=node:node /prod/server ./server
COPY --from=builder --chown=node:node /app/frontend/dist ./frontend/dist

USER node

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/dist/index.js"]
