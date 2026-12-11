# Enviro Team Connect dashboard. Build from the repository root:
#   docker build -f apps/web/Dockerfile -t enviro-web .
FROM node:22-bookworm AS build
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @enviro/web... --filter @enviro/shared
COPY packages/shared packages/shared
COPY apps/web apps/web
# Where the dashboard forwards /api requests when they aren't routed to the API directly.
ARG API_URL=http://api:8080
ENV API_URL=$API_URL NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @enviro/shared build && pnpm --filter @enviro/web build

FROM gcr.io/distroless/nodejs22-debian12:nonroot
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
EXPOSE 8080
CMD ["apps/web/server.js"]
