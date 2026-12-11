# Connecting Xero (one-off setup)

Enviro Team Connect has its own link to Xero so it can read staff from Xero Payroll now, and send
approved timesheets back in Stage 2. Xero needs to know about the app first. This takes about
five minutes and is free on Xero's Starter developer plan.

## 1. Register the app with Xero

1. Sign in at <https://developer.xero.com/app/manage> with the Xero login you use for Enviro.
2. Click **New app** and fill in:
   - **App name:** Enviro Team Connect
   - **Integration type:** Web app
   - **Company or application URL:** https://www.envirofs.com.au
   - **Redirect URI:** the dashboard address followed by `/api/xero/callback`.
     For testing on a computer that's `http://localhost:3000/api/xero/callback`.
     Once the app is online it will be something like `https://team.envirofs.com.au/api/xero/callback`
     (you can add more than one).
3. Tick the terms and click **Create app**.
4. Open **Configuration**. Copy the **Client id**, then click **Generate a secret** and copy that too.
   Keep the secret private; treat it like a password.

## 2. Give the keys to the server

Put them in `apps/api/.env` (never in the code or GitHub):

```
XERO_CLIENT_ID="paste the client id"
XERO_CLIENT_SECRET="paste the secret"
```

Restart the server.

## 3. Connect

1. Sign in to Enviro Team Connect as the Owner.
2. Go to **Settings → Xero** and click **Connect to Xero**.
3. Xero asks you to approve access. Pick the **Enviro Facility Services** organisation.
   Your Xero login needs Payroll admin access.
4. You're sent back to Enviro Team Connect, which now shows **Connected**.

## 4. Import staff

Click **Check Xero for changes**. You'll see every employee in Xero Payroll and what will happen:

| Shows | Means |
|---|---|
| Add | New to Enviro Team Connect. Comes in as a Cleaner with an invitation waiting. |
| Update | Already here (matched by email). Name, phone, job title, start date or employment type will be updated. |
| Suspend | Finished up in Xero. Their access is switched off. |
| Up to date | Nothing to change. |
| Skip | Can't be imported, usually because there's no email in Xero. |

Untick anyone you don't want, then click **Import**. Run it again any time; it only changes what's different.

## What the app can and can't see in Xero

- It asks for: your login identity, **read** access to Payroll employees and settings, and Payroll timesheets
  (used from Stage 2 to send approved hours).
- It never reads or stores bank details, tax file numbers or pay rates.
- Keys are stored encrypted. The Owner can disconnect at any time under **Settings → Xero**.

## Sending approved hours to Xero (Stage 2)

1. In **Settings, Xero**, choose which Xero pay item to use for ordinary hours, and (optionally) Saturday, Sunday and
   public holiday hours. Penalty rates come from how each pay item is set up in Xero.
2. Check **Settings, Public holidays** has the ACT days (one button adds them).
3. Make sure each person is linked to their Xero employee (the staff import does this).
4. In **Timesheets**, approve the hours, then press **Send to Xero** and pick the pay calendar and period.

Hours go onto each person's **draft** timesheet for that pay period. Nothing is paid until you approve the pay run in
Xero. Each record is only ever sent once, and records that have been sent are locked in Enviro Team Connect.
Hours are counted on the day the person clocked on. Overtime rules are not worked out yet; do those in Xero for now.
