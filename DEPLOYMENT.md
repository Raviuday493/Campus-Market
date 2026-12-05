# Deploying Campus Marketplace

The simplest reliable setup, all on free tiers for a beta:

| Piece | Service | Why |
| --- | --- | --- |
| App | **Vercel** (Hobby) | Made for Next.js; HTTPS, deploys from Git |
| Database | **Neon** Postgres (Free) | Managed, serverless-friendly connection pooling, point-in-time restore |
| Photos | **Cloudinary** (Free) | Vercel's disk doesn't persist; Cloudinary also resizes photos and serves WebP/AVIF |
| Email | **Resend** (Free) | Verification codes |

Free-tier limits to keep an eye on: Resend sends **100 emails a day / 3,000 a month**.
Every login is an email now (there are no passwords), as are sign-ups and "resend code".
Sessions last 7 days, so each active student needs roughly one email a week, but a busy
launch day could pass 100. Resend Pro ($20/month, 50,000 emails) removes the daily cap. Cloudinary gives 25 credits a month
(1 credit ≈ 1 GB stored or 1 GB delivered). Neon Free has 0.5 GB of storage and pauses
when idle (the first request after a pause takes about a second). Vercel Hobby is for
non-commercial projects.

---

## 1. Database (Neon)

1. Create a project at https://neon.tech. Pick the region closest to campus
   (Singapore, or Mumbai if offered) and Postgres 17.
2. On the project dashboard, **Connect** shows two connection strings:
   - **Pooled** (host contains `-pooler`): the app uses this. Append
     `&pgbouncer=true&connect_timeout=15` to it.
   - **Direct** (turn off "Connection pooling"): used for migrations and backups.
3. Create the tables, from this folder on your laptop:

   ```bash
   DATABASE_URL='<direct connection string>' npx prisma migrate deploy
   ```

   It should list the three migrations and end with "All migrations have been successfully applied".
   Run the same command whenever a new folder appears in `prisma/migrations/`, before deploying
   the code that needs it. Never run `prisma migrate dev` or `migrate reset` against this database.

## 2. Photos (Cloudinary)

1. Sign up at https://cloudinary.com.
2. In the console, **Settings → API Keys** shows the **Cloud name**, **API Key** and **API Secret**.
3. Nothing else to configure. Photos are stored under `campus-marketplace/`.

## 3. Email (Resend)

Resend can only email other people from a domain you own. (The default `onboarding@resend.dev`
sender only delivers to your own Resend login.) Any cheap domain works, such as a `.in` or `.xyz`.

1. Sign up at https://resend.com.
2. **Domains → Add Domain.** A sending subdomain such as `mail.yourdomain.in` keeps your main
   domain's email reputation separate.
3. Add the DNS records Resend shows at your domain registrar: an MX and an SPF `TXT` record on
   `send.mail.yourdomain.in`, and a DKIM `TXT` record on `resend._domainkey.mail.yourdomain.in`.
   Also add a DMARC record: `TXT` on `_dmarc.yourdomain.in` with value `v=DMARC1; p=none;`.
4. Click **Verify** and wait until the domain shows **Verified** (minutes to a few hours).
5. **API Keys → Create API Key**: permission "Sending access", limited to that domain.
6. `EMAIL_FROM` becomes `Campus Marketplace <noreply@mail.yourdomain.in>`.

## 4. App (Vercel)

1. Push this repository to GitHub (private is fine) and **Add New → Project** on
   https://vercel.com, importing it. The defaults are right: framework Next.js, build command
   `npm run build` (which also runs `prisma generate`).
2. Before the first deploy, add these **Environment Variables**, for Production (and Preview,
   if you will use preview deployments; the build needs `DATABASE_URL`):

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | Neon **pooled** string + `&pgbouncer=true&connect_timeout=15` |
   | `SESSION_SECRET` | a new one: `openssl rand -base64 32` (never reuse the development one) |
   | `ALLOWED_EMAIL_DOMAINS` | `pilani.bits-pilani.ac.in` |
   | `RESEND_API_KEY` | from Resend |
   | `EMAIL_FROM` | `Campus Marketplace <noreply@mail.yourdomain.in>` |
   | `CLIENT_IP_HEADER` | `x-real-ip` (set by Vercel; visitors can't forge it) |
   | `CLOUDINARY_CLOUD_NAME` | from Cloudinary |
   | `CLOUDINARY_API_KEY` | from Cloudinary |
   | `CLOUDINARY_API_SECRET` | from Cloudinary |

   Mark `SESSION_SECRET`, `RESEND_API_KEY`, `CLOUDINARY_API_SECRET` and `DATABASE_URL` as
   **Sensitive**.
3. **Settings → Functions → Function Region**: choose the region nearest your Neon database
   (for example `sin1` Singapore, or `bom1` Mumbai to match a Mumbai database).
4. Deploy. If a variable is missing, the server refuses to start and the **Logs** tab says which.
5. Optional: **Settings → Domains** to use `market.yourdomain.in` instead of `*.vercel.app`.

## 5. Smoke test after each deploy

1. Open the site on your phone; the homepage loads.
2. Sign up with your own campus email. The code arrives (check Spam too; Resend's **Emails**
   page shows "Delivered").
3. Verify, post a listing with a photo, and check the photo shows.
4. In a private window, log in as a second student, search for it, and open it; the
   WhatsApp/Email buttons appear.
5. Mark it sold, then delete it.

## 6. Backups

- Neon keeps a restore history (point-in-time restore; check **Settings → Storage → History
  retention** for your plan). Use it to roll back mistakes.
- Also keep your own copies, for example daily during the beta:

  ```bash
  BACKUP_DATABASE_URL='<direct connection string>' scripts/backup-db.sh
  ```

  This writes `backups/campus-marketplace-<time>.dump` (git-ignored, needs Docker). Copy backups
  somewhere other than this laptop. Restoring a backup made with pg_dump 17 into Postgres 16
  prints one harmless `transaction_timeout` error.
- Photos stay on Cloudinary when listings are edited, and are deleted from it when a seller
  removes them or deletes the listing.

## 7. Logs and monitoring

- Vercel **Logs** shows server errors. The app logs failures such as `[email] Resend rejected
  the message` and `[photos] Cloudinary upload failed`, but never codes, passwords or keys.
  Hobby keeps logs for a short time only, so check them soon after a problem is reported.
- Add a free uptime check (UptimeRobot, Better Stack) on the homepage URL. The homepage reads
  the database, so it also catches database outages.
- Resend's dashboard shows bounces and spam complaints. Cloudinary's shows usage against the
  free credits.

## What the app enforces in production

- `next start` (and each Vercel function) refuses to run if a required variable above is
  missing, if `SESSION_SECRET` is under 32 characters, or if photos have nowhere lasting to go.
- Session cookies are `HttpOnly`, `Secure` and `SameSite=Lax`. Sessions can be revoked
  (logout, or "Log out of all devices").
- Rate limits per IP (using `CLIENT_IP_HEADER`) and per account are stored in Postgres.
- Security headers (CSP, HSTS, frame blocking) come from `next.config.ts`.
