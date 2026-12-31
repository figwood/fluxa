FROM node:22-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@12.21.0 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/db/package.json ./packages/db/
COPY packages/providers/package.json ./packages/providers/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN pnpm install --frozen-lockfile

COPY . .

RUN pnpm --filter @fluxa/web build && pnpm --filter @fluxa/api bundle:node

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    STATIC_DIR=/app/public \
    DATA_DIR=/data \
    FLUXA_DATA_FILE=/data/fluxa-store.json \
    DATABASE_PATH=/data/fluxa.db \
    ARTIFACTS_DIR=/data/artifacts

RUN addgroup -g 1001 -S nodejs && adduser -S fluxa -u 1001 \
    && mkdir -p /data/artifacts /app/data \
    && chown -R fluxa:nodejs /data /app/data

COPY --from=builder /app/apps/api/dist/node.js ./server.js
COPY --from=builder /app/apps/web/dist ./public

USER fluxa
EXPOSE 3000

CMD ["node", "server.js"]
