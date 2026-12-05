# Deploying Campus Marketplace

The simplest reliable setup, all on free tiers for a beta:

| Piece | Service | Why |
| --- | --- | --- |
| App | **Vercel** (Hobby) | Made for Next.js; HTTPS, deploys from Git |
| Database | **Neon** Postgres (Free) | Managed, serverless-friendly connection pooling, point-in-time restore |
| Photos | **Cloudinary** (Free) | Vercel's disk doesn't persist; Cloudinary also resizes photos and serves WebP/AVIF |

The marketplace sends no email, so there is no email service to set up. Cloudinary gives 25 credits a month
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

## 3. App (Vercel)

1. Push this repository to GitHub (private is fine) and **Add New → Project** on
   https://vercel.com, importing it. The defaults are right: framework Next.js, build command
   `npm run build` (which also runs `prisma generate`).
2. Before the first deploy, add these **Environment Variables**, for Production (and Preview,
   if you will use preview deployments; the build needs `DATABASE_URL`):

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | Neon **pooled** string + `&pgbouncer=true&connect_timeout=15` |
   | `CLIENT_IP_HEADER` | `x-real-ip` (set by Vercel; visitors can't forge it) |
   | `CLOUDINARY_CLOUD_NAME` | from Cloudinary |
   | `CLOUDINARY_API_KEY` | from Cloudinary |
   | `CLOUDINARY_API_SECRET` | from Cloudinary |

   Mark `CLOUDINARY_API_SECRET` and `DATABASE_URL` as **Sensitive**.
3. **Settings → Functions → Function Region**: choose the region nearest your Neon database
   (for example `sin1` Singapore, or `bom1` Mumbai to match a Mumbai database).
4. Deploy. If a variable is missing, the server refuses to start and the **Logs** tab says which.
5. Optional: **Settings → Domains** to use `market.yourdomain.in` instead of `*.vercel.app`.

## 4. Smoke test after each deploy

1. Open the site on your phone; the homepage loads with no sign-in.
2. Post a listing with a photo and a contact number. Copy the private management link shown.
3. Open the public listing in a private window: the number and **Call seller** button show.
4. Open the management link: mark it sold, then available, then delete a test listing.
5. Check that `/login` and `/signup` send you to the homepage.

## 5. Backups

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

## 6. Logs and monitoring

- Vercel **Logs** shows server errors. The app logs failures such as `[photos] Cloudinary upload
  failed`, but never management tokens or keys.
  Hobby keeps logs for a short time only, so check them soon after a problem is reported.
- Add a free uptime check (UptimeRobot, Better Stack) on the homepage URL. The homepage reads
  the database, so it also catches database outages.
- Cloudinary's dashboard shows usage against the free credits.

## What the app enforces in production

- `next start` (and each Vercel function) refuses to run if a required variable above is missing,
  or if photos have nowhere lasting to go.
- Management tokens are 256 random bits; only their SHA-256 hash is stored. Wrong tokens get a 404.
- Rate limits per IP (using `CLIENT_IP_HEADER`) are stored in Postgres.
- Security headers (CSP, HSTS, frame blocking) come from `next.config.ts`.
