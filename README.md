# Campus Marketplace

Students on campus buy and sell books, cycles, electronics and anything else.
The site is public: anyone with the link can browse, post and manage listings. There
are no accounts, no sign-in and no email.

Stack: Next.js 16 (App Router, Cache Components), Prisma + PostgreSQL, Tailwind CSS.

## Setup

```bash
npm install
cp .env.example .env              # DATABASE_URL is the only required setting in development
docker compose up -d              # Postgres on localhost:5433
npx prisma migrate dev            # create or update tables and generate the client
npm run dev                       # http://localhost:3000
```

## Using it

- **Browse and search** on the home page, with categories and a search box. No sign-in.
- **Post a listing** with **Sell**. Each listing needs a contact number (Indian mobile).
  Photos are optional, up to four.
- **Keep your private management link.** Posting shows it once. It is the only way to edit,
  mark sold or delete that listing. Anyone who has it can change the listing, so don't share
  it. The browser also remembers it on **My listings**, but clearing the browser's data
  deletes it, so save the link somewhere safe.
- **Contact details are public.** Anyone with a listing's link can see the number and call it.

### Listings posted before this change

Listings created while accounts existed have no management link. To give each one a link, run
this once against the database you want to change, and save the printed links:

```bash
PUBLIC_URL=http://localhost:3000 npx tsx scripts/issue-manage-links.ts
```

Each link is printed once. Listings that already have a link are not changed.

## Security

- **Management links** carry 256 random bits. Only a SHA-256 hash of the token is stored, never
  the token. The token is never shown on public pages, and the management page is marked
  not-for-search-engines and sends no referrer.
- **Wrong or missing tokens** get the same not-found page as a missing listing, so a token guess
  can't tell whether a listing exists. The proxy checks the token before the page starts, so the
  status code is a real 404.
- **Rate limits** are counted in the `RateLimit` table, so they hold across restarts and across
  several app servers without Redis. Per client IP: 30 new listings per hour, and 120 edit, mark-sold
  or delete attempts per 15 minutes. Limited requests get a message saying how long to wait.
- **Security headers** (CSP, HSTS, X-Frame-Options and others) are set in `next.config.ts`.

### Production checklist

`next start` refuses to start unless these are right (it prints what is missing): `DATABASE_URL`,
one of `CLIENT_IP_HEADER` / `TRUSTED_PROXY_HOPS` / `IP_RATE_LIMITS=off` (see `.env.example`), and
the `CLOUDINARY_*` variables on Vercel. Serve the site over HTTPS only.

## Data kept from accounts

The `User`, `Session`, `EmailCode` and `EmailVerification` tables are no longer used by the app. They
are kept so existing rows are not dropped. Dropping them deletes those rows, so it needs an explicit
decision first. Listings keep their optional `sellerId`, which is now always empty for new listings.

## Tests

Requires Docker (Postgres) and Google Chrome installed.

```bash
npm run test:unit   # rate limiter, management tokens, phone numbers, configuration, search, photos
npm run test:e2e    # production build + Chrome: browsing, posting, management links, theme
npm test            # both
```

Tests use a separate `campus_marketplace_test` database (created automatically), a temporary uploads
folder and no email, so they never touch your data.

## How it is organised

| Path | What it does |
| --- | --- |
| `prisma/schema.prisma` | `Listing` and `RateLimit`, plus legacy account tables kept for their data |
| `src/lib/manage-token.ts` | Makes, hashes and checks the private management tokens |
| `src/lib/contact.ts` | The contact number rule (Indian mobile, stored as +91…) |
| `src/lib/rate-limit.ts`, `src/lib/client-ip.ts` | Rate limits, and finding the client IP without trusting forged headers |
| `src/lib/config.ts`, `src/instrumentation.ts` | Production config checks at startup |
| `src/lib/device-listings.ts` | The management links remembered on this device (My listings) |
| `src/app/actions/listings.ts` | Post, edit, mark sold and delete; each checks the token and the rate limit |
| `src/app/manage/[id]/[token]/page.tsx` | The private management page |
| `src/proxy.ts` | Real 404s for missing listings and wrong management tokens |
| `src/lib/uploads.ts`, `src/lib/cloudinary.ts`, `src/lib/photo.ts` | Photo validation, storage on disk or Cloudinary, and photo URLs |

Photos are stored in `/uploads` (git-ignored) in development, and on Cloudinary when the `CLOUDINARY_*`
variables are set (required on Vercel). The listing form shrinks large photos in the browser and strips
JPEG metadata such as GPS location before upload.

To deploy, see [DEPLOYMENT.md](DEPLOYMENT.md).

If the project lives in an iCloud-synced folder (such as Desktop on macOS), iCloud can create copies like
`file 2.ts` inside `.next` that break builds. Move the project elsewhere, or delete `.next` and rebuild.
