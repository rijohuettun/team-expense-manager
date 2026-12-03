# Team Expense Manager

Internal expense app for a construction company. Each construction site is a **project**; the team records **debits** (expenses) and **credits** (payments received from the client) against it, and sees received, spent and net per project.

Installable on phones and desktops (PWA). Standard package: 1 admin + 4 members.

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Login, temporary passwords, team & seat limit, categories, projects (create / close / delete with 30-day recycle bin / restore), debit & credit entries, filters, dashboard | **Done** |
| 2 | Receipt photos (Cloudflare R2, presigned uploads), Excel / PDF reports (individual, team, category-wise; day, month, whole project, date range), forgot-password email (Resend), offline app shell (Serwist) | Next |
| 3 | Oracle Cloud deployment, nightly backups to R2, restore drill | After 2 |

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
npm run typecheck
npm run build
```

## Database changes

Edit `apps/api/src/db/schema.ts`, then `npm run db:generate -w @tem/api` and commit the new SQL in `apps/api/drizzle/`. The API applies pending migrations when it starts (`RUN_MIGRATIONS=true`).

## Deploy (Docker Compose)

```bash
cp .env.example .env            # fill in POSTGRES_PASSWORD, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
docker compose up -d --build
docker compose run --rm api node apps/api/dist/seed.js    # first run only: admin + categories
```

Only the web app is published, on `127.0.0.1:${WEB_PORT}` (default 8090). Put HTTPS in front with the host's Caddy:

```
expenses.example.com {
    reverse_proxy 127.0.0.1:8090
}
```

HTTPS is required for installing the app on phones and, from Phase 2, for the camera.

## Project rules

- Projects: only **active** projects take new or changed entries. Only a **closed** project can be deleted, and the admin must type its name. Deleted projects stay in the recycle bin for 30 days (restorable), then are purged with their entries.
- Entries: the person who recorded an entry, or the admin, can edit or delete it while its project is active. Debits need a category; credits take "Received from" (defaults to the project's client).
- Accounts: the admin adds members up to `SEAT_LIMIT` and gets a one-time temporary password to share. Switching a member off or resetting their password signs them out everywhere.
