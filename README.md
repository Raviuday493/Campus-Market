# Campus Marketplace

Students on campus buy and sell books, cycles, electronics and anything else.
Only campus email addresses can sign up.

Stack: Next.js 16 (App Router, Cache Components), Prisma + PostgreSQL, Tailwind CSS.

## Setup

```bash
npm install
cp .env.example .env              # then set SESSION_SECRET: openssl rand -base64 32
docker compose up -d              # Postgres on localhost:5433
npx prisma migrate dev            # create tables and generate the client
npm run dev                       # http://localhost:3000
```

`ALLOWED_EMAIL_DOMAINS` in `.env` controls which email domains can sign up (comma-separated).

## Signing in

There are no passwords. Students sign up with their name and BITS email (plus an optional
WhatsApp number and hostel), and log in by entering their email: a 6-digit code is emailed
and entering it signs them in. Entering a code also verifies the email, which is needed to
post or edit listings. Contact details are controlled per listing (see below).

Codes expire after 10 minutes, allow 5 tries, can be resent every 60 seconds (at most 5 per
hour), and are stored only as a keyed hash. Sessions last 7 days.

Emails are sent with [Resend](https://resend.com) (`RESEND_API_KEY` and `EMAIL_FROM`).

### Reading codes locally

`.env.development.local` (git-ignored, used only by `npm run dev`) sends email to a local
inbox instead of Resend:

```bash
npm run mailbox   # inbox at http://localhost:3025
npm run dev       # app at http://localhost:3000
```

Nothing leaves your computer. Delete `.env.development.local` to use real Resend settings
from `.env` while developing.

## Contact details

Each listing has its own contact details, filled in under the description on the sell form:
phone (optional, Indian mobile), email (prefilled with your verified BITS email), up to three
other handles (Telegram, Instagram or free text), and the method buyers should use.

Who can see them is chosen per listing:

- **Share after I accept a request** (default): hidden from everyone for now. Buyers will get the
  details once a seller accepts their request, which isn't built yet.
- **Show on my listing**: signed-in, verified students see them on the listing. Anonymous
  visitors never do.
- **Keep private**: never shown. Buyers are meant to use in-app chat, which isn't built yet.

Listings posted before this change have no contact details, so they show none until the seller
edits them. Telegram and Instagram handles become links; free text is shown as text only.

## Security

- **Sessions** are rows in the `Session` table; the cookie holds a signed token naming one.
  Logging out deletes that row, so a copied cookie stops working at once. "Log out of all
  devices" (in the account menu) deletes every session for the account.
- **Rate limits** are counted in the `RateLimit` table, so they hold across restarts and
  across several app servers without Redis. Per IP: 100 logins / 15 min, 30 sign-ups / hour,
  60 code emails / hour, 120 code checks / 15 min (generous, because a hostel network can
  share one address). Per account: 10 failed logins / 15 min. Limited requests get a
  friendly message saying how long to wait.
- **Security headers** (CSP, HSTS, X-Frame-Options and others) are set in `next.config.ts`.

### Production checklist

`next start` refuses to start unless all of these are set (it prints what is missing):
`DATABASE_URL`, `SESSION_SECRET` (32+ characters), `ALLOWED_EMAIL_DOMAINS`, `RESEND_API_KEY`,
`EMAIL_FROM`, and one of `CLIENT_IP_HEADER` / `TRUSTED_PROXY_HOPS` / `IP_RATE_LIMITS=off`
(see `.env.example`), plus the `CLOUDINARY_*` variables on Vercel. Serve the site over HTTPS only; session cookies are marked `Secure`.

## Tests

Requires Docker (Postgres) and Google Chrome installed.

```bash
npm run test:unit   # OTP service, rate limiter, IP parsing, config checks, tokens, phones, search
npm run test:e2e    # production build + Chrome: sign-up → verify → listings, authorization,
                    # sessions, rate limits, headers, bug fixes, layout at 320–1280 px
npm test            # both
```

Tests use a separate `campus_marketplace_test` database (created automatically), a temporary
uploads folder, and a local stand-in for the Resend API, so they never touch your data or send
real email. Set `CHROME_PATH` to use a different Chromium-based browser.

## How it is organised

| Path | What it does |
| --- | --- |
| `prisma/schema.prisma` | `User`, `Listing`, `EmailVerification`, `Session` and `RateLimit` models |
| `src/lib/auth.ts` | `getCurrentUser()` / `requireUser()` / `requireVerifiedUser()`: the only way pages and actions read the session |
| `src/lib/verification.ts` | Issues, emails and checks verification codes |
| `src/lib/email.ts` | Sends email through Resend |
| `src/lib/contact.ts` | Contact-detail rules (phone, email, handles, preferred method) and who may see them; shared by the form and the listing page |
| `src/lib/seller-contact.ts` | The only way a listing's contact details reach a page; decided per viewer on the server |
| `src/lib/session*.ts` | Signed JWT in an httpOnly cookie, backed by a revocable `Session` row |
| `src/lib/rate-limit.ts`, `src/lib/client-ip.ts` | Rate limits, and finding the client IP without trusting forged headers |
| `src/lib/config.ts`, `src/instrumentation.ts` | Production config checks at startup |
| `src/lib/uploads.ts`, `src/lib/cloudinary.ts`, `src/lib/photo.ts` | Photo validation (type checked from file bytes, 3 MB, max 4), storage on disk or Cloudinary, and photo URLs |
| `src/app/actions/` | Server Actions for auth and listings; each re-checks the user and ownership |
| `src/app/uploads/[file]/route.ts` | Serves uploaded photos |
| `src/proxy.ts` | Redirects logged-out visitors away from `/sell`, `/my-listings` and edit pages; real 404s for missing listings |

Photos are stored in `/uploads` (git-ignored) in development, and on Cloudinary when the
`CLOUDINARY_*` variables are set (required on Vercel). The listing form shrinks large photos
in the browser and strips JPEG metadata such as GPS location before upload.

To deploy, see [DEPLOYMENT.md](DEPLOYMENT.md).

If the project lives in an iCloud-synced folder (such as Desktop on macOS), iCloud can create
copies like `file 2.ts` inside `.next` that break builds. Move the project elsewhere, or delete
`.next` and rebuild.
