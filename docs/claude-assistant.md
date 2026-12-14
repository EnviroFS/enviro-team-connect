# Claude assistant: setup, cost and privacy

## Turning it on

1. Create an account for Enviro at **platform.claude.com** (Anthropic's developer site, separate from a
   claude.ai subscription), add a payment card, and set a monthly spend limit there as a backstop.
2. Create an API key (Settings › API keys). It starts with `sk-ant-`.
3. In Enviro Team Connect, sign in as the Owner and open **Settings › Claude assistant**. Paste the key and save.
   (Whoever hosts the app can instead set `ANTHROPIC_API_KEY` on the server; that wins over the app setting.)
4. Choose the model and the monthly limit. The daily brief appears on managers' dashboards from the next morning,
   or straight away when they open it.

## What it costs

Anthropic charges per "token" (about three-quarters of a word) read and written:

| Model | Per million tokens read | Per million written | Typical brief | Typical question |
|---|---|---|---|---|
| Claude Opus 5.5 (default) | US$4 | US$20 | 3–8 cents | 5–15 cents |
| Claude Sonnet 5.5 | US$2 | US$10 | 2–4 cents | 3–8 cents |
| Claude Haiku 5.5 | US$0.10 | US$0.50 | under 1 cent | under 1 cent |

Ten managers with a brief every working day plus a few questions each is likely US$20–60 a month on Opus.
The app stops using Claude for the rest of the month once the limit set in Settings is reached; the brief's
follow-up list keeps working without it.

## Privacy

- Under Anthropic's Commercial Terms, Anthropic may not train models on what the app sends or receives.
- Anthropic deletes API inputs and outputs within 30 days (longer only where needed for safety enforcement or law).
- Claude only receives what a question needs: names, roles, sites, shift times, hours, checklist and inspection
  results, training and policy progress. Never passwords, emails, phone numbers, home addresses, GPS points or photos.
- Supervisors' briefs and questions only cover their own contract groups. Each manager's conversations are
  private to them and stored in Enviro's own database.
- Claude can't change anything. Drafts are shown to the manager, who sends them.
