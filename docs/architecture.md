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

## Stage 3 additions

- **One form engine** for cleaning checklists, quality inspections and other forms (`FormTemplate.kind`).
  Questions live as JSON sections on the template and are checked by `packages/shared/src/forms.ts`, which
  also holds the scoring and answer rules, so the phone and the server agree exactly.
- **Submissions keep a copy of the questions** they were started with (`FormSubmission.sections`), so editing a
  template never changes past records. Templates carry a version number that goes up when questions change.
  Used templates can't be deleted, only switched off.
- **Scoring**: tick boxes and pass/fail count 0 or 1, star ratings count 0–100% (1 star = 0%, 5 stars = 100%),
  multiplied by each question's importance (1–5). N/A and hidden questions don't count. Any "not done", fail or
  1–2 star answer needs a note.
- **Checklists are tied to clock-ons**: a cleaner can only start a site's checklist while clocked on there, and it
  is linked to that `TimeEntry`. "Proof of clean" counts completed clock-ons that have every assigned checklist done.
- **Photos and signatures** are shrunk on the phone (max 1600 px JPEG), sent as base64 to
  `POST /api/submissions/:id/attachments` (the only route that accepts bodies over 1 MB), checked by their first
  bytes, and stored through `FileStorageService` in `UPLOAD_DIR`. Swap that one service for S3 (Sydney) when
  hosting is set up. Photos taken but removed before submitting are deleted. Photos are served only to people
  who can see the submission.
- **PDF reports** are drawn with PDFKit (`apps/api/src/forms/report-pdf.ts`) in the brand colours.

## Training and coaching

- **Courses → lessons → quiz.** `TrainingCourse` holds who must do it (everyone, roles, contract groups via
  `TrainingCourseGroup`, named people via `TrainingCourseUser`) and an optional due date. Group membership is
  worked out live with `GroupsService.effectiveMembers`, so people who join a group later get the course too.
  Lessons hold a video, written steps (one per line) and quiz questions as JSON, checked by
  `packages/shared/src/training.ts`.
- **Quiz answers never leave the server.** Staff get questions without the right answer; the server marks them
  and a lesson only counts as done when every answer is right. `TrainingLessonCompletion` is the training record.
  Courses that staff have started can't be deleted, only archived. Managers previewing drafts aren't recorded.
- **Videos.** Either a YouTube / Vimeo link (shown through the privacy-friendly player address) or an uploaded
  file. Uploads go to `PUT /api/training/lessons/:id/video` as the raw request body, streamed straight to
  `FileStorageService` (never held in memory), checked by their first bytes (MP4, MOV or WebM), and capped at
  `TRAINING_VIDEO_MAX_MB` (1 GB by default).
- **Playback.** A video player can't send the sign-in header, so `GET /api/training/lessons/:id/video-link` gives a
  signed link that works for one person and one video for 6 hours. `GET /api/training/videos/:id` supports range
  requests so phones only download what they watch and staff can skip ahead.
- **Hosting note.** Videos are large. When hosting is set up, keep them in Amazon S3 (Sydney) and ideally serve them
  through CloudFront. For long videos, unlisted YouTube links avoid storage and data costs altogether.
