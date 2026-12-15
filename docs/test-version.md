# The Clean IQ test version

A copy of Clean IQ on the internet, filled with made-up sample data, for trying everything out before going live.
It runs on [Render](https://render.com) using their free plan.

## What it is (and isn't)

- **Made-up data only.** Four sample schools and early learning centres, eleven sample staff, three weeks of roster,
  clock-ons, checklists, inspections, an end of major clean report, chats, announcements, policies, training and a
  client portal with two reports already shared. Don't put real staff or school details in it.
- **Sample logins** are listed on the sign-in page. They all use the one test password you choose when setting it up.
- **No two-factor codes** are asked for in the test version, so you can jump between logins quickly.
  (The real system will require them for Owners, Admins and Supervisors.)
- **Not connected** to Xero or email. Reports are still shared in the client portal; they just aren't emailed.
  The Claude assistant works if you paste a key in Settings, but you don't need to.
- **Reset sample data**: the Owner login has a button at the bottom of the menu that wipes everything and starts again
  with fresh sample data dated around today. Use it whenever the dates get stale or you want a clean slate.
- **Every change** merged into the main code updates the test version automatically within about 10 minutes.

## Limits of the free plan

- **It goes to sleep** after 15 minutes with nobody using it. The next visit takes about a minute to wake up
  (you'll see a loading page). Nothing is lost when it sleeps.
- **The free database lasts 30 days.** After that Render asks you to upgrade it (about US$6 a month) or it's deleted
  14 days later. For a test version that's fine: you can also delete it and set it up again in five minutes.
- **It's hosted in Singapore**, Render's closest region. The real system will be hosted in Australia (Sydney).
- Training videos are limited to 40 MB in the test version.

## Setting it up (about 10 minutes, once)

1. Go to **https://dashboard.render.com/register** and sign up with **"GitHub"** (use the GitHub account that owns
   `envirofs/enviro-team-connect`). Render asks for no payment details for the free plan.
2. When Render asks to connect to GitHub, choose **"Only select repositories"**, pick **enviro-team-connect**, and
   click **Install**.
3. In the Render dashboard, click **New +** (top right), then **Blueprint**.
4. Choose **enviro-team-connect** from the list and click **Connect**.
5. Give the Blueprint a name, for example **Clean IQ test**. Render shows what it will create:
   a web service **clean-iq-test** and a database **clean-iq-test-db**, both on the Free plan.
6. It asks for one value, **DEMO_PASSWORD**. Type a test password of at least 12 characters (for example
   `CleanIQ-test-2026`). This is the password for every sample login, so write it down.
7. Click **Deploy Blueprint**. The first build takes about 10 minutes.
8. When it says **Live**, click **clean-iq-test**. The address at the top (something like
   `https://clean-iq-test.onrender.com`) is your test version. Open it on your computer and your phone.

## Trying it out

- **Owner** (`owner@demo.envirofs.test`): the full admin dashboard. Look at the daily brief, roster, timesheets,
  results and reports, the client portal, training and policies.
- **Kate, area supervisor** (`kate@demo.envirofs.test`): what a supervisor sees for the Northside schools. On a phone,
  try starting an *End of major clean report*, then send it to the client.
- **Mia, cleaner** (`mia@demo.envirofs.test`): best on a phone. The shifts, clock-on, checklists, chats, training and
  policies a cleaner sees. Clock-on only works within 150 m of the (sample) school, so you'll see the "you're not at
  the site" message unless you're standing at Belconnen Primary.
- **Pat, school business manager** (`pat@demo.envirofs.test`): the client portal, with the shared reports and messages.

Tip: use a normal window for one login and a private/incognito window for another to see both sides at once
(for example Kate sending a report and Pat receiving it).

## Turning it off

In the Render dashboard, open **clean-iq-test** → **Settings** → **Delete Web Service**, and the same for
**clean-iq-test-db**. Nothing else needs to be done.

## For developers

- `render.yaml` describes the two Render pieces. `Dockerfile` builds the API server and web dashboard into one
  container; `scripts/start.sh` updates the database tables and runs both.
- `DEMO_MODE=true` turns on: sample data when the database is empty (`apps/api/src/demo`), the sample logins on the
  sign-in page, no two-factor, and the Owner's reset button (`POST /api/demo/reset`). It refuses to start with a Xero
  app configured.
- `FILE_STORAGE=database` keeps photos, PDFs and videos in PostgreSQL (the `StoredFile` table), because the free
  server has no lasting disk.
