# Architecture

The full plain-English plan and roadmap lives in the project's Claude Doc
("Enviro Team Connect: architecture and roadmap"). This file is the developer summary.

## Layout

```
apps/api        NestJS server (TypeScript). REST API under /api.
apps/web        Next.js admin dashboard and (later) client portal.
apps/mobile     Expo staff app (from Stage 2).
packages/shared Roles, validation rules and types shared by every app.
```

## Key decisions

- **One language (TypeScript)** across server, web and mobile.
- **PostgreSQL + PostGIS** (PostGIS from Stage 1 for geofences). Prisma for database access and migrations.
- **Single company deployment**: one database for Enviro, no multi-tenant layer.
- **Auth**: Argon2id password hashes; 15-minute access tokens (JWT, HS256) plus 30-day rotating refresh
  tokens stored only as SHA-256 hashes. Reusing an old refresh token revokes the whole chain.
  Browsers get the refresh token as an `HttpOnly; SameSite=Strict` cookie scoped to `/api/auth`;
  the mobile app sends `x-client: mobile` and keeps it in secure device storage.
- **Every request re-checks the session and account status**, so suspensions take effect immediately.
- **Two-factor (TOTP) is mandatory** for Owner, Admin and Supervisor roles. Secrets are encrypted at
  rest with AES-256-GCM. Codes can't be replayed.
- **Lockout**: 5 failed attempts locks an account for 15 minutes. Rate limiting on all auth routes.
- **Audit log**: append-only record of sign-ins and every administrative change.
- **The web app proxies `/api` to the API server**, so cookies are first-party.

## Roles

`OWNER > ADMIN > SUPERVISOR > TEAM_LEADER > CLEANER > CLIENT`. A person can only manage people
in roles below their own (Owners can manage everyone). Nobody can change their own role, and the
last active Owner can't be demoted or suspended.

## Stage 1 additions

- **Sites** store a pin (latitude/longitude) and a circular geofence radius (50–1000 m). Distances use the
  haversine formula in `packages/shared` (`distanceMetres`). PostGIS is available in the database image
  for polygon boundaries later.
- **Contract groups** hold sites and hand-picked members. Optional rules (role, employment type, staff
  custom fields) add members automatically; membership is worked out when read, so it's always current.
  Supervisors and team leaders only see groups they belong to, and sites in those groups.
- **Custom fields** are defined per target (staff or site) and values are stored as JSON on the record,
  checked against the definitions on every save.
- **Xero**: OAuth 2.0 authorisation code flow with PKCE and a one-time state record. Tokens are encrypted
  with the same AES-256-GCM key as two-factor secrets and refreshed automatically. Employee import reads
  Payroll AU `Employees` (100 per page), previews changes, and never changes roles. Tests run against a
  fake Xero server (`apps/api/test/xero.spec.ts`).
- **Maps** use OpenStreetMap tiles and Nominatim address search from the browser (low volume, within their
  usage policy). Swap for a paid provider if volume grows.
