# Clean IQ (Enviro Team Connect)

Clean IQ is the staff and operations platform for Enviro Facility Services (commercial cleaning for schools and
early learning centres, Canberra). The owner is not a developer: explain changes in plain English.

- pnpm monorepo: `apps/api` (NestJS 11 + Prisma 6 + PostgreSQL), `apps/web` (Next.js 15 + Tailwind 4),
  `packages/shared` (roles, zod schemas, types; build it first with `pnpm build:shared`).
- API tests are end-to-end against a real Postgres test database (`apps/api/test`). Run `pnpm test`.
- The API must be compiled with `tsc` (decorator metadata). Don't run it with tsx/esbuild.
- Validate every request body/query with a shared zod schema via `ZodPipe`.
- Every route is signed-in by default; mark public routes with `@Public()`. Restrict with `@Roles()`.
- Record every administrative change with `AuditService.record`.
- Use the brand colours in `docs/brand.md`. Australian English in all user-facing text.
