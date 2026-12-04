# Security

How Team Expense Manager is protected, what the December 2026 audit found, and what to do when something leaks.

## Reporting a problem

Email the maintainer rather than opening a public issue. Include what you found and how to reproduce it.

## How the app is protected

| Area | What's in place |
|---|---|
| Sign-in | Passwords hashed with bcrypt (cost 12). New passwords must be 12–72 characters. They can't contain the person's name, email or the company name, can't be a dressed-up common word ("Password@2026"), and are checked against known data breaches (Have I Been Pwned: only 5 characters of the hash leave the server). |
| Guessing | Five wrong passwords for one email lock that email for 15 minutes, from any IP, and the owner gets an email. Each IP is also limited: 10 sign-ins per 15 minutes, 300 API requests per minute. The lock answers the same way for unknown emails, so it doesn't reveal who has an account. |
| Sessions | One row per signed-in device. The cookie is `httpOnly`, `SameSite=Lax`, and `Secure` behind HTTPS. A session ends after 30 days, or after 7 days unused. Signing out ends it on the server, so a copied cookie stops working. People see their devices on the Account page and can sign any of them out. The admin can sign a member out everywhere. A password change or reset signs out every other device. |
| Access | Deny by default: every API route needs a session unless it's on a short public list (sign-in, forgot/reset password, health), and a test checks every route. Permission checks live in the API: members can't reach admin actions, or edit or delete other people's entries, whatever the browser sends. Admin pages also redirect members to the dashboard. |
| Forged requests (CSRF) | Besides the SameSite cookie, the API refuses changes a browser sends from another site (`Sec-Fetch-Site`, `Origin` against `APP_URL`). There is no CORS: the browser only talks to the app's own origin. |
| Input | Every request body and query is validated with Zod (types, lengths, real dates, whole-paise amounts). SQL goes through Drizzle's parameterised queries, never string building. |
| XSS | React escapes all output, and nothing uses `dangerouslySetInnerHTML`. Every page has a Content-Security-Policy with a fresh nonce per request: only the app's own scripts run, nothing can frame the app, and forms can only post to it. API answers have `default-src 'none'`. Uploaded files are limited to JPG/PNG/WebP/PDF and served with `nosniff`. Email HTML escapes names. |
| Headers | `Content-Security-Policy`, `Strict-Transport-Security` (over HTTPS), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` (camera only), `Cross-Origin-Opener-Policy`. Search engines are told not to index the app. No `X-Powered-By`. |
| Files | Uploads and views use 15-minute signed links. On the local driver they also need a session. Paths are checked against traversal, and the size and type are checked after upload. |
| Secrets | Server-side only: none reach the browser bundle (checked by searching the build). `.env` is git-ignored and Docker-ignored. In production the API refuses to start with example or patterned secrets, a short database password, insecure cookies on an https `APP_URL`, or debug logging. Logs hide cookies and signed-link signatures. |
| Database | Postgres is on an internal Docker network with no internet access and no published port. The app logs in as its own role: it owns the expenses database but isn't a superuser, so it can't run programs or read server files, and it can't connect to other databases. Queries time out after 30 s. |
| Containers | The app containers run as a non-root user, with all Linux capabilities dropped; every container has `no-new-privileges`. Only the web app's port is published, and only on loopback, for Caddy. |
| Dependencies | `npm audit` is clean (two transitive packages are pinned to fixed versions with `overrides`). Dependabot opens weekly update PRs. CI runs the tests and `npm audit`, and scans the full Git history for secrets with gitleaks. |
| Debug | Production builds only: no source maps in the browser, no stack traces in API answers, `MAIL_LOG` and demo data refused in production. |

## Audit, December 2026

| # | Check | Result |
|---|---|---|
| 1 | API keys hidden | ✅ Only the API reads secrets. The web container gets none; the client bundle contains none. |
| 2 | `.env` variables | ✅ Validated at start-up. Production now refuses placeholders, weak values and debug logging. |
| 3 | Admin routes hidden | ✅ Enforced by the API (403 for members), and admin pages redirect members. |
| 4 | Authentication | ✅ **Improved:** server-side device sessions, idle timeout, real sign-out, account lockout. |
| 5 | Access control | ✅ Deny by default and tested route by route. Members can't touch other people's entries or admin data. |
| 6 | Form sanitising | ✅ Zod on every input, with length caps. File names are cleaned before they go into download headers. |
| 7 | XSS | ✅ **Added** a nonce-based CSP. No raw-HTML rendering anywhere. |
| 8 | Rate limiting | ✅ **Fixed:** limits were keyed to whatever IP the client claimed in `X-Forwarded-For`. They now use the address Caddy saw (`TRUST_PROXY_HOPS`). Added a global limit and per-email lockout. |
| 9 | API endpoints | ✅ Default-deny, body size limits, plain 404s, generic 500s. |
| 10 | CORS | ✅ Not enabled: same-origin only, through the web app's `/api` proxy. Origin checks added for writes. R2 bucket CORS is limited to the app's address (see README). |
| 11 | Security headers | ✅ **Added** on pages; API headers tightened. |
| 12 | Debug mode | ✅ Off in production builds, and refused in production config. |
| 13 | Dependencies | ✅ **Fixed** every advisory `npm audit` reported (uuid via exceljs, esbuild via drizzle-kit), and updated packages within their current versions. `npm audit`: 0 vulnerabilities. |
| 14 | Unused code | ✅ **Removed** `@fastify/sensible` (unused) and a duplicate `zod` dependency in the web app. |
| 15 | Exposed files | ✅ `/.env`, `/.git`, `package.json`, source maps and path-traversal probes all return 404 or 401. |
| 16 | Database access | ✅ **Added** a least-privilege app role and an internal-only network. |
| 17 | Password hashing | ✅ bcrypt cost 12 with a constant-time dummy check for unknown emails. **Added** the 72-byte limit (bcrypt silently ignores the rest). |
| 18 | Secrets on GitHub | ✅ All 8 commits on every branch scanned: no real secrets, only test fixtures and placeholders. GitHub secret scanning and push protection are on. ⚠️ **The repository is public**, so the client's application code is visible to anyone. It holds no secrets, but making it private is recommended. |
| 19 | Full audit | ✅ This document. 71 API tests, including 25 security tests; browser tests on desktop and phone; header and file probes. |
| 20 | Leaked passwords | ✅ **Added** the breach check, lockout with email alert, device list, "sign out other devices", admin "sign out everywhere", and the runbook below. |

Not done yet, and worth considering: two-factor sign-in for the admin (TOTP), and nightly encrypted database backups with a restore test (Phase 3).

## If something leaks

**A person's password** (they told someone, typed it on a shared computer, or got a lockout email they didn't cause)
1. They sign in, change the password on the Change password page, then choose **Sign out other devices** on the Account page.
2. If they can't sign in, the admin opens Team & access and uses **Reset password**. That signs them out everywhere and gives a one-time temporary password.

**A lost or stolen phone**
- The owner signs it out from the Account page on another device, or the admin uses **Sign out everywhere** for them. Change the password too if the phone wasn't locked.

**The admin password**
1. Change it right away, and choose **Sign out other devices**.
2. Check Team & access for members or changes you don't recognise, and check Recently deleted on the Projects page.
3. If you can't sign in at all, use **Forgot password** on the sign-in page (needs email set up). Otherwise, run this on the server:
   ```bash
   docker compose run --rm api node apps/api/dist/reset-password.js admin@company.com
   ```
   It prints a one-time temporary password, signs the account out everywhere, cancels pending reset links and lifts the wrong-password lock. Works for any account.

**`JWT_SECRET` (the `.env` file was exposed)**
1. Generate a new value: `openssl rand -hex 32`.
2. Put it in `.env`, then run `docker compose up -d api`.

Everyone is signed out, and every file link stops working. Nothing else is lost.

**Database password**
1. Run:
   ```bash
   docker compose exec db psql -U postgres -c "alter role expenses password '<new>'"
   ```
2. Update `POSTGRES_PASSWORD` in `.env`.
3. Run `docker compose up -d api`.

The database isn't reachable from outside the server, but rotate anyway.

**R2 keys or the Resend key**
1. Revoke the key in the Cloudflare or Resend dashboard.
2. Create a new one, put it in `.env`, and restart the API.

**A secret committed to Git by mistake**
1. Revoke it first. Rewriting history doesn't help once it has been pushed.
2. Then remove it from the code.

GitHub push protection blocks most known key formats before they land.

## Before going live

- [ ] `.env`: random `JWT_SECRET`, `POSTGRES_PASSWORD` and `POSTGRES_SUPERUSER_PASSWORD` (each from `openssl rand -hex 24` or longer); `COOKIE_SECURE=true`; `APP_URL` set to the exact https address.
- [ ] Remove `ADMIN_PASSWORD` from `.env` after the admin's first sign-in.
- [ ] Caddy in front (HTTPS), using the snippet in the README.
- [ ] The R2 bucket is private, its CORS allows only the app's address, and the API token only has access to that bucket.
- [ ] Settings > Advanced Security: turn on the dependency graph, Dependabot alerts and Dependabot security updates.
- [ ] Make the GitHub repository private.
- [ ] Server: SSH keys only, firewall allows 22/80/443 only, automatic security updates on.
