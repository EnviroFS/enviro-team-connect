# Enviro Team Connect API server. Build from the repository root:
#   docker build -f apps/api/Dockerfile -t enviro-api .
FROM node:22-bookworm AS build
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @enviro/api... --filter @enviro/shared
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @enviro/shared build && pnpm --filter @enviro/api build

# Small, locked-down runtime image (no shell, non-root) that includes the OpenSSL library Prisma needs.
FROM gcr.io/distroless/nodejs22-debian12:nonroot
ENV NODE_ENV=production PORT=8080
COPY --from=build /app /app
WORKDIR /app/apps/api
EXPOSE 8080
# start.js updates the database, then starts the server.
CMD ["start.js"]
