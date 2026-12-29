# syntax=docker/dockerfile:1
FROM oven/bun:1.3-alpine AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM deps AS build
COPY . .
RUN bun run routes && bun run paraglide && bun run build

FROM oven/bun:1.3-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps  /app/node_modules ./node_modules
COPY --from=build /app/dist         ./dist
COPY --from=build /app/src/server   ./src/server
COPY --from=build /app/src/shared   ./src/shared
COPY --from=build /app/package.json ./package.json

# Health is checked by compose; the container is not "up" until Postgres and
# Redis answer through it.
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=6 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1

EXPOSE 3000
CMD ["bun", "run", "src/server/index.ts"]
