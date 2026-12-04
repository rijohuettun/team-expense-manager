# Team Expense Manager

Internal expense app for a construction company. Each construction site is a **project**; the team records **debits** (expenses) and **credits** (payments received from the client) against it, and sees received, spent and net per project.

Installable on phones and desktops (PWA). Standard package: 1 admin + 4 members.

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Login, temporary passwords, team & seat limit, categories, projects (create / close / delete with 30-day recycle bin / restore), debit & credit entries, filters, dashboard | **Done** |
| 2 | Receipt photos and payment proof (Cloudflare R2 or server disk), Excel / PDF reports (individual, team, category-wise; day, month, whole project, date range), forgot-password email (Resend), offline app shell and install button | **Done** |
| 3 | Oracle Cloud deployment, nightly backups to R2, restore drill | Next |

## Stack

- **apps/web**: Next.js 16 (App Router) + React 19 + Tailwind CSS 4 + TanStack Query. Talks to the API through a same-origin `/api` proxy, so the session cookie stays first-party.
- **apps/api**: Fastify 5 + Drizzle ORM + PostgreSQL. JWT in an httpOnly cookie, bcrypt passwords, rate-limited login.
- **packages/shared**: Zod schemas, money helpers and response types used by both apps.

Money is stored and sent as **integer paise** (`bigint`), never floats.

## Run it locally

Needs Node 22+ and a PostgreSQL 15+ server.

```bash
npm install
cp apps/api/.env.example apps/api/.env        # point DATABASE_URL at your Postgres
createdb expenses_dev

npm run db:seed                               # migrations + admin + default categories
SEED_DEMO=true npm run db:seed -w @tem/api    # optional: 4 demo members, 2 projects, 8 entries

npm run dev:api                               # http://localhost:4000
npm run dev:web                               # http://localhost:3000
```

Sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `apps/api/.env`; you'll be asked to set your own password. Demo members sign in as `member1@example.com` … `member4@example.com` with `demo-member-1`.

## Tests and checks

```bash
createdb expenses_test
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/expenses_test npm test   # API integration tests (wipes that database)
# Optional: the R2/S3 driver against a local mock (pip install "moto[server]")
moto_server -p 9010 &  S3_TEST_ENDPOINT=http://127.0.0.1:9010 npm test
npm run typecheck
npm run build
```

## Database changes

Edit `apps/api/src/db/schema.ts`, then `npm run db:generate -w @tem/api` and commit the new SQL in `apps/api/drizzle/`. The API applies pending migrations when it starts (`RUN_MIGRATIONS=true`).

## Deploy (Docker Compose)

```bash
cp .env.example .env            # fill in POSTGRES_PASSWORD, POSTGRES_SUPERUSER_PASSWORD, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
docker compose up -d --build
docker compose run --rm api node apps/api/dist/seed.js    # first run only: admin + categories
```

Only the web app is published, on `127.0.0.1:${WEB_PORT}` (default 8090). Put HTTPS in front with the host's Caddy:

```
expenses.example.com {
    reverse_proxy 127.0.0.1:8090
    # Uploads go to R2 directly; this only caps what reaches the server.
    request_body max_size 12MB
    header -Server
}
```

Caddy replaces any `X-Forwarded-For` a client sends with the real address, and the API trusts exactly that one hop (`TRUST_PROXY_HOPS=1`), so rate limits can't be dodged by inventing an IP. Behind a different proxy, make sure it does the same.

The database container creates the app's own, non-superuser login on its first start (`deploy/db-init`). An install whose data folder was created before this keeps working as before. To switch it to the separate login, back up, run `docker compose down`, move `./data/postgres` aside, start again and restore. For a test install, just delete the folder.

If nobody can sign in to reset a password (usually the only admin, with email not set up), run `docker compose run --rm api node apps/api/dist/reset-password.js <email>` on the server. It prints a one-time temporary password.

See [SECURITY.md](SECURITY.md) for how the app is protected, the audit, and what to do if a password or key leaks.

HTTPS is required for installing the app on phones and for the camera.

### Receipt files: Cloudflare R2 (recommended) or the server disk

`STORAGE_DRIVER=local` keeps files in the `uploads` Docker volume; include it in backups. `STORAGE_DRIVER=s3` sends them to a bucket instead: the browser uploads and views files directly through 15-minute signed links, so file bytes never pass through the server.

For Cloudflare R2:

1. Create a bucket (e.g. `tem-receipts`); leave public access off.
2. Create an R2 API token with **Object Read & Write** on that bucket only. Put its keys in `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`, the bucket name in `S3_BUCKET`, and `https://<account id>.r2.cloudflarestorage.com` in `S3_ENDPOINT`.
3. Add a CORS policy to the bucket so phones can upload to it (use your real app address):

```json
[
  {
    "AllowedOrigins": ["https://expenses.example.com"],
    "AllowedMethods": ["PUT", "GET"],
    "AllowedHeaders": ["content-type"],
    "MaxAgeSeconds": 3600
  }
]
```

Files of deleted entries and projects are removed from the bucket when the 30-day recycle bin is purged.

### Forgot-password email (Resend)

Verify your sending domain in Resend, then set `RESEND_API_KEY`, `MAIL_FROM` (e.g. `Expenses <no-reply@example.com>`) and `APP_URL`. Without them the login page tells people to ask the admin, who can still reset passwords from Team & access. For local development, `MAIL_LOG=true` prints the email, link included, to the API console instead.

## Project rules

- Projects: only **active** projects take new or changed entries. Only a **closed** project can be deleted, and the admin must type its name. Deleted projects stay in the recycle bin for 30 days (restorable), then are purged with their entries.
- Entries: the person who recorded an entry, or the admin, can edit or delete it while its project is active. Debits need a category; credits take "Received from" (defaults to the project's client). Dates can't be later than today, India time: entries record money that has already moved, so a post-dated cheque is entered on the day it clears.
- Accounts: the admin adds members up to `SEAT_LIMIT` and gets a one-time temporary password to share. Switching a member off, resetting their password or "Sign out everywhere" ends all their sign-ins.
- Sign-in: five wrong passwords lock that email for 15 minutes. New passwords are 12+ characters, not built from the person's name, email or the company name, and not in a known data breach. People see and end their signed-in devices on the Account page.
- Files: JPG, PNG, WebP or PDF, up to 10 MB and 5 per entry. Photos are shrunk to 1600 px JPEG on the phone before upload. The same people who can edit an entry can add or remove its files, and only while the project is active.
- Reports: every signed-in person can download any report (they can already see every entry). Excel has a summary, the client payments and every line; PDF stops at 3,000 lines and asks for Excel instead.
- Password reset by email: the answer is the same whether or not the email has an account; links work once, for 30 minutes; at most 3 per person per hour; using one signs out every other session.
- Offline: the service worker keeps the app shell and the pages already opened, never anything from `/api`. With no connection the app says so; entries are not queued offline.
