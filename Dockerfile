# Builds Clean IQ (API server + web dashboard) into one container.
# Used by the hosted test version (see render.yaml and docs/test-version.md); also works for any Docker host.
FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile
# The web dashboard passes /api/... to the API server running alongside it in the same container.
ENV API_URL=http://127.0.0.1:4000 NEXT_TELEMETRY_DISABLED=1
RUN pnpm build:shared && pnpm --filter @enviro/api build && pnpm --filter @enviro/web build
# The web dashboard's standalone server needs its pictures and styles copied next to it.
RUN cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static \
 && cp -r apps/web/public apps/web/.next/standalone/apps/web/public

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app /app
RUN chmod +x scripts/start.sh
EXPOSE 3000
CMD ["bash", "scripts/start.sh"]
