# Clean IQ

The staff and operations platform for **Enviro Facility Services**: rosters, GPS time clock, cleaning
checklists, quality inspections, messaging, client portal, incidents, equipment and reporting, built for
schools and early learning centres across Canberra and the region.

This code is owned by Enviro Facility Services.

## What's built so far

**Stage 0: Foundations**

- Secure sign-in for staff, managers and (later) clients
- Six roles: Owner, Admin, Area supervisor, Team leader, Cleaner, Client contact
- Two-factor login (authenticator app) required for Owners, Admins and Supervisors
- Add staff with an invitation link, change roles, suspend access, reset passwords and lost phones
- Automatic lockout after 5 wrong passwords
- A permanent audit log of every sign-in and change
- Branded admin dashboard that works on desktop, tablet and phone

**Stage 1: People and sites**

- Connect to Xero and import staff from Xero Payroll (preview first, then import)
- Staff profiles: job title, employment type, start and finish dates, notes
- Custom fields for staff and sites (for example WWVP card, uniform size)
- Sites with address, map pin and a clock-on boundary circle, plus a map of all sites
- Import all your sites from a spreadsheet
- Contract groups ("smart groups") that link a contract's sites, staff and client contacts,
  with automatic membership rules
- Supervisors and team leaders only see the sites and groups they belong to

**Stage 2: Rostering and time**

- Roster board with repeating shifts, open shifts and publishing
- GPS clock-on and clock-off inside each site's boundary, with breaks
- Timesheet review and approval, then approved hours sent to Xero Payroll as draft timesheets

**Stage 3: Checklists, inspections and forms**

- A drag-and-drop form builder: tick boxes, pass/fail, star ratings, yes/no, written answers, numbers,
  dates, lists, photos and signatures, with "only show this if…" questions and must-answer questions
- Cleaning checklists linked to sites: staff see them on their phone when they clock on, tick tasks off,
  take proof photos and explain anything not done
- Quality inspections scored area by area against a pass mark, with a branded PDF report for the client
- Other forms (for example supplies requests) any staff member can fill in
- Results and reports page, plus a "proof of clean" summary of which visits had their checklist done
- Ready-made Enviro templates for schools, early learning centres and site inspections

**Training and coaching**

- Build short video courses on correct cleaning procedures: each lesson has a video (uploaded from a phone or
  computer, or a YouTube / Vimeo link), numbered written steps and optional quiz questions
- Choose who must do each course: everyone, certain roles, contract groups or named people (for coaching),
  with a due date
- Staff see "Training to do" on their phone, and can watch any published course from the training library
  whenever they're unsure how to do a job
- Progress per course and per person, including who is overdue
- Ready-made courses: washroom cleaning, early learning centre hygiene and chemical safety

**Claude assistant for managers**

- A daily brief each weekday morning for Owners, Admins and Supervisors: missed and late clock-ons, open shifts,
  timesheets waiting, failed inspections and checklist problems, unread messages, unconfirmed announcements,
  overdue training and policy sign-offs, with Claude's short written summary of what to do first
- "Ask Claude": questions about staff, rosters, hours, quality, training and policies, answered from your records
  (it can look things up but never change anything)
- "Write a message" and a "Help me write" button in announcements and chats, for drafts you check and send yourself
- The Owner adds the Anthropic key, picks the model and sets a monthly spending limit; spending is shown by
  feature and by person. See [docs/claude-assistant.md](docs/claude-assistant.md)

See [docs/xero-setup.md](docs/xero-setup.md) to connect Xero, [docs/architecture.md](docs/architecture.md) for the technical design and
[docs/brand.md](docs/brand.md) for colours.

## Test version

To try Clean IQ on the internet with made-up sample data before going live, see
[docs/test-version.md](docs/test-version.md). It takes about ten minutes to set up on Render's free plan.

## Running it on a computer (for developers)

You need Node.js 22, pnpm 10 and either Docker or PostgreSQL 16.

```bash
# 1. Install everything
pnpm install

# 2. Start the database (or use your own PostgreSQL)
docker compose up -d

# 3. Settings: copy the examples and fill in real secrets
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
#    Generate secrets with: openssl rand -base64 48   (and openssl rand -base64 32 for ENCRYPTION_KEY)

# 4. Create the database tables
pnpm build:shared
pnpm --filter @enviro/api db:migrate

# 5. Create the first Owner account
OWNER_EMAIL=you@example.com OWNER_FIRST_NAME=First OWNER_LAST_NAME=Last pnpm --filter @enviro/api seed:owner
#    …or, on an empty test database, fill it with made-up demo staff, sites and a roster:
#    pnpm --filter @enviro/api build && DEMO_PASSWORD=choose-one pnpm --filter @enviro/api seed:demo

# 6. Run the server and the dashboard (two terminals)
pnpm dev:api     # http://localhost:4000/api
pnpm dev:web     # http://localhost:3000
```

Sign in at http://localhost:3000. Owners are asked to set up two-factor login on first sign-in.

## Checks

```bash
pnpm typecheck   # catches mistakes in the code
pnpm test        # runs the automated tests against the enviro_test database
pnpm build       # production build of server and dashboard
```

These run automatically on GitHub for every change.

## Roadmap

| Stage | What it adds |
|---|---|
| 0 | Foundations: secure logins, roles, two-factor, audit log, dashboard ✅ |
| 1 | People and sites: Xero staff import, 100 sites with GPS boundaries, contract groups ✅ |
| 2 | Rostering and GPS time clock, timesheet approval, hours to Xero ✅ |
| 3 | Checklists, custom forms and quality inspections ✅ |
| 4 | Messaging, announcements and in-app calling |
| 5 | Client portal, incident reporting, equipment register |
| 6 | Management reporting, security review, launch |
