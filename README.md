# JU Alap

Anonymous one-to-one **text-only** chat for Jahangirnagar University students.
Original name and design, inspired by the anonymous-chat format. Not an official JU service.

## Features
- Landing page with 18+ / JU-student self-declaration and safety rules (emergency 999)
- Optional department + batch, with same-department / same-batch matching preference
- Random 1-to-1 matching queue, online count, typing indicator
- Next / Leave / Report / Block (blocked pairs never rematch)
- Auto-filter: links only (social accounts and other contact details are allowed)
- Rate limit (25 msgs/min), 500-character limit, no photos, no signup
- Chats live in server memory only and are deleted when a chat ends.
  Only a **reported** chat keeps a snapshot (last 50 messages) for moderation.
  There is no auto-flagging and no live supervision of unreported chats.
- **Permanent reports & bans:** with `DATABASE_URL` set (free Neon Postgres),
  report snapshots, reason, department/batch, timestamps, status
  (open/reviewed/resolved) and bans survive restarts and redeploys.
  Tables are auto-created on first start. Without `DATABASE_URL` the app
  falls back to in-memory storage (local dev/tests only).
- Privacy: raw anonymous client IDs are **never stored or shown**; bans match
  on HMAC-SHA256 hashes (keyed by `BAN_HASH_SECRET`). Raw IP addresses are
  kept only for moderation: the reported user's IP on a report, and the
  banned user's IP on a ban, shown to the admin so they can unban later.
  Deleting the report or unbanning removes that IP.
- Admin page at `/admin.html`, protected by the `ADMIN_TOKEN` environment variable:
  view reports, set report status, ban a reported user, delete reports.
  Banning also kicks the user's live socket immediately.
- Mobile responsive, Bangla/English mix.

## Run locally
```bash
npm install
ADMIN_TOKEN=choose-a-long-random-secret npm start
# open http://localhost:3000   (admin: http://localhost:3000/admin.html)
# Without DATABASE_URL this runs in in-memory mode (reports/bans reset on restart).
npm test   # db unit test (mock Postgres) + smoke test (match, filter, report, ban, admin)
```

## Deploy free: Neon Postgres (database) + Render (website)

### Step 1 — Create the free database on Neon
1. Create a free account at neon.tech (no card needed for the free plan).
2. Create a new project (any name, e.g. `ju-stranger-adda`; pick the region closest to Bangladesh, e.g. Singapore).
3. On the project dashboard, copy the **connection string**. It looks like:
   `postgresql://user:password@ep-xxxx-pooler.ap-southeast-1.aws.neon.tech/dbname?sslmode=require`
   Keep it secret — it is a password. You do not need to create any tables;
   the app auto-creates `reports` and `bans` on first start.

### Step 2 — Deploy the website on Render
1. Create a free account at render.com and a free GitHub account if you do not have them.
2. Put this folder in a GitHub repository (upload the files; do **not** upload `node_modules` or `.env`).
3. In Render: **New → Blueprint**, connect the repo. `render.yaml` is detected automatically:
   free web service, `npm install --omit=dev`, `npm start`, health check `/health`,
   generated `ADMIN_TOKEN` and `BAN_HASH_SECRET`, and a prompt for `DATABASE_URL`.
4. When prompted, paste the Neon connection string as `DATABASE_URL`. Deploy.
   Render gives you a public URL like `https://ju-stranger-adda.onrender.com` — that is the link JU students open.
5. In Render → your service → **Environment**, copy the generated `ADMIN_TOKEN` value and keep it secret.
   Use it at `https://your-url/admin.html` to review reports.
   Never change `BAN_HASH_SECRET` after launch — old bans would stop being recognised.
6. Optional: buy/attach a custom domain later in Render → Settings → Custom Domains.

Free-tier notes: the Render service sleeps after inactivity, so the first visitor may wait ~30–60 seconds.
The live queue/chats are in memory and reset on restart (by design — chats are temporary),
but **reports and bans now persist in Neon Postgres** across restarts and redeploys.
If `DATABASE_URL` is missing or wrong, the app logs the error: with a wrong value it
refuses to start (so you notice), with no value it runs in in-memory mode.

Railway works similarly (New Project → Deploy from GitHub, set `ADMIN_TOKEN`).
Vercel is **not** suitable for the Socket.IO server as-is (serverless, no long-lived WebSocket server).

## Safety / moderation responsibilities
- JU identity is self-declared only — say so publicly (the site already does).
- Check `/admin.html` regularly, ban abusers, and never publish report snapshots.
- Keep the link filter on; do not add photo sharing.
- Bans match on hashed client ID **and** hashed IP. On shared hall Wi-Fi an IP
  ban can also block other students on the same network — ban from a report
  only when you are sure, and expect some collateral on shared connections.
- If the site grows, add: IP-based rate limiting and a clear takedown/contact email.

## Stack
Node.js + Express + Socket.IO + `pg` (Neon Postgres). No build step. `npm start` runs everything.
