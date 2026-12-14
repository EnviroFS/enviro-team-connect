# Architecture

The full plain-English plan and roadmap lives in the project's Claude Doc
("Enviro Team Connect: architecture and roadmap", written before the app was renamed Clean IQ). This file is the developer summary.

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

## Stage 4 additions

- **Group chats** (`Conversation.kind = GROUP`): one per contract group, created the first time anyone lists their chats.
  Membership isn't stored; it is the group's members worked out live (rules included), minus client contacts.
  Owners and admins can see and post in every group chat. Switched-off groups' chats become read-only.
- **Direct chats** (`DIRECT`): one per pair of people (`directKey` = both ids sorted). Only the two people can read them,
  not even the owner. Cleaners can message managers (team leader and up) and people who share a contract group;
  managers can message anyone on staff. Suspended people can't be messaged.
- **Read tracking**: `ConversationMember.lastReadAt` per person per chat. The first time someone sees a group chat their
  position starts at "now", so new starters aren't flooded with old unread messages. Unread totals come from one SQL query.
- **Messages are never deleted from the database.** Deleting sets `deletedAt` and hides the text and photo in the app.
  Owners, admins and supervisors can remove other people's messages in group chats; that is recorded in the audit log.
  Photos use the same shrink-on-phone, byte-sniffing and `FileStorageService` path as Stage 3 (`chats/<id>/...`).
- **New messages arrive by polling** (every 4 s in an open chat, 10 s for the chat list, 30 s for the red badges, and paused
  when the tab is hidden). This needs nothing extra on the server. When hosting is set up, swap to WebSockets and add
  push notifications (web push / the app stores) without changing the data model.
- **Announcements** go to all staff or chosen groups (audience worked out live). Optional "I've read and understood"
  confirmation; managers see seen/confirmed counts and a per-person list. Supervisors can only announce to their own groups.
  The badge counts unseen announcements plus ones still waiting for your confirmation. Taking one down archives it.
- **Calling** uses `tel:` links (`telLink` in `packages/shared/src/messages.ts`), which open the phone's own dialler.
  Phone numbers are only sent to people allowed to see them (`canSeePhoneNumber`): managers see everyone's,
  cleaners see managers' only. In-app voice/video calling (WebRTC via a provider such as Twilio or LiveKit) is a later add-on.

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
## Policies and procedures (read and accept)

- **Documents and versions**: `PolicyDocument` holds the title, type, audience and days-to-accept. Each `PolicyVersion`
  is either the draft being prepared (`sentAt` empty) or a sent version, which never changes. A version can have a file
  (PDF, Word .docx, JPG or PNG, up to 20 MB), written text shown in the app, or both.
- **Uploads** are sent as raw bytes (`PUT /api/policies/:id/draft/file?fileName=…`, `Content-Type: application/octet-stream`),
  the only route that accepts bodies up to 20 MB. Files are checked by their first bytes *and* their name, and stored
  through the same `FileStorageService` as checklist photos (under `policies/`).
- **Audience** (JSON on the document): all staff, whole roles, contract groups (using the groups' automatic rules too)
  and named people. Suspended people and client contacts are never included.
- **Sign-offs**: sending a version creates one `PolicySignoff` per person with a due date. Opening the file (or the page,
  for text-only documents) records `viewedAt`; accepting needs the person to have opened it, tick the box and type their
  own full name (compared ignoring capitals and spacing). The IP address and browser are kept with the acceptance and an
  audit entry is written. Sending a new version marks older unaccepted sign-offs as replaced (`supersededAt`); everyone
  in the audience is asked to accept the new one. People added to the audience later are sent the current version
  straight away; new starters show as "not yet sent" with a one-click catch-up.
- Sent documents can't be deleted, only switched off, so the sign-off record is kept.

## Claude assistant

- **One gateway** (`apps/api/src/assistant/claude.service.ts`) holds the Anthropic client, checks the key, on/off
  switch and monthly limit before every call, and records each call's tokens and cost in `AssistantUsage`.
  Key: `ANTHROPIC_API_KEY` on the server, or pasted by the Owner (stored with the same AES-256-GCM key as
  two-factor secrets). Default model `claude-opus-5-5` with adaptive thinking; effort `low` for drafts, `medium`
  for briefs and questions. Opus and Sonnet requests use Anthropic's server-side refusal fallback
  (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`).
- **Facts first.** `BriefFactsService` works out the follow-up list straight from the database (no AI), scoped to
  the manager (supervisors: their contract groups). Claude only writes the summary on top, so the list is still
  complete when Claude is off, over budget or failing. Briefs are prepared by an in-process timer every few minutes
  after the brief time (weekdays by default), one per manager per day (`DailyBrief`).
- **Questions** use the Messages API with a manual tool loop (at most 8 steps; the last forces an answer) over
  read-only, strict-schema lookups in `chat-tools.ts`. Every lookup goes through the manager's scope. Drafts come
  back through a `prepare_draft` tool and are shown as cards; nothing is ever sent or changed by Claude.
  The full message history is kept on `AssistantConversation.transcript` (thinking blocks included, as the API
  requires) and is private to its owner.
- **Data minimisation.** Lookups return names, roles, sites, times, scores and progress only: no emails, phone
  numbers, addresses, GPS points or photos.
- Tests run against a pretend Claude server (`apps/api/test/assistant.spec.ts`).

## End of major clean reports and the client portal

- **Major clean reports** are a fourth form kind (`MAJOR_CLEAN`) on the same form engine, so the check sheet is fully
  customisable in the form builder. Only managers (team leader and up) can fill one in, always for a chosen site.
  The starter template ("End of major clean report") follows the SafetyCulture layout the team already sends: four
  areas (Entrances/Foyers/Lobbies, Kitchens, Toilets/Showers, Offices/Labs/Open Areas/Classrooms/Stairs) rated 1 to 5
  with photos on each item, then Observations and a manager signature. Ratings on major clean reports score as points
  out of 5 (`RATING_POINTS_KINDS`), so a 4 earns 4/5. The PDF (`major-clean-pdf.ts`) has a summary table (score,
  flagged items, site, date, prepared by, report number), per-area scores, numbered photo thumbnails and photo pages at
  the end. Photo questions can be marked `photoStage: BEFORE | AFTER | COVER`; the first cover photo (the front of the school in the starter) is shown large under the report heading. Optional questions left blank are left out.
- **Client contacts only reach the portal.** The auth guard closes every route to the `CLIENT` role unless its `@Roles`
  names `CLIENT` or it carries `@ClientAllowed()` (only the auth controller: sign out, password, `me`). New routes are
  therefore closed to clients by default.
- **Client contacts** (`ClientContact`): each contract's contacts with a position picked from a list (Principal, Business
  manager, Maintenance and so on), best phone number and email. The school (in the portal) and managers can add and edit
  them. Ticking "Can use the client portal" creates or reuses a `CLIENT` account, adds it to the group and emails an
  invite; unticking removes the group membership (and signs them out if they have no other contract). Nobody can remove
  their own access. Client accounts added on the group page get a contact card automatically.
- **Portal access** is per contract group: a client contact must be added to the group by hand (rules never give
  portal access) and the group must be active. Owners and admins manage every portal; supervisors only their groups.
- **Clients see only what is shared** (`PortalItem`, never the original submission or its photos) and the conversation
  (`PortalMessage`). A shared report stores the PDF as it was at that moment (`PortalFile`). Taking an item down hides it
  and its file straight away. Opening it records `clientViewedAt`.
- **Uploads** (clients and staff): raw bytes to `PUT /api/portal/groups/:id/files?fileName=…`, up to 20 MB, checked by
  first bytes and name (JPG, PNG, WebP, PDF, .docx, .xlsx). Phone photos are shrunk in the browser first. An upload is
  private to its uploader until it is attached to a message or shared.
- **Email** goes through `MailService` (nodemailer, any SMTP service such as Microsoft 365 or Amazon SES). One email per
  recipient, reply-to the manager who sent it, PDF attached (files over 10 MB are linked instead). Every attempt is kept
  in `EmailLog`. With `SMTP_HOST` blank, sharing still works and emails are recorded as "not set up". Tests use
  `MAIL_TRANSPORT=test` (in-memory outbox).
- **Unread**: `PortalRead` per person per group. Managers' badge counts client messages; clients' counts new Enviro
  messages and newly shared items.
