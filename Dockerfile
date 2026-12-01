FROM node:24-bookworm-slim AS web-build
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/index.html web/tsconfig*.json web/vite.config.ts ./
COPY web/public ./public
COPY web/pwa ./pwa
COPY web/src ./src
COPY shared /app/shared
RUN VITE_AI_LIFE_MODE=personal npm run build

FROM node:24-bookworm-slim AS app
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl tzdata \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
COPY server/prisma ./prisma
# Startup uses the Prisma CLI for migrations and tsx for the server sources.
RUN npm ci --include=dev \
    && npm cache clean --force \
    && install -d -m 0700 -o node -g node data
COPY server/tsconfig.json ./
COPY server/src ./src
COPY shared /app/shared
COPY scripts/database.mjs /app/scripts/database.mjs
COPY --from=web-build /app/web/dist /app/web/dist

ENV NODE_ENV=production \
    AI_LIFE_MODE=personal \
    AI_LIFE_WEB_ROOT=/app/web/dist \
    HOST=0.0.0.0 \
    PORT=8787
USER node
EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=5s --start-period=120s --retries=4 \
    CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then(r => { if (!r.ok) process.exit(1) }).catch(() => process.exit(1))"
CMD ["sh", "-c", "node --import tsx src/prepareDatabase.ts && exec node --import tsx src/index.ts"]
