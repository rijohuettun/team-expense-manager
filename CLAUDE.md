# Rules for working on this repo

- Monorepo with npm workspaces: `apps/api` (Fastify + Drizzle), `apps/web` (Next.js), `packages/shared` (Zod schemas + types). Put request/response shapes in `packages/shared` and import them on both sides.
- Money is integer paise everywhere (`amountPaise`). Convert user input with `rupeesToPaise`, display with `formatPaise` / `<Money>`. Never use floats for money.
- Every permission check lives in the API (`app.authenticate`, `app.requireAdmin`, `loadEditable`, `assertProjectOpen`). The UI only hides buttons.
- Schema change: edit `apps/api/src/db/schema.ts`, run `npm run db:generate -w @tem/api`, commit the generated SQL. Never edit an applied migration.
- Add an API integration test in `apps/api/test` for every new rule; run `npm test` before committing.
- Web filters live in the URL (`useUrlState`) so views can be bookmarked.
- UI primitives are in `apps/web/src/components/ui.tsx` (plain Tailwind). When adding shadcn/ui, install components with the shadcn CLI only (they go to `components/ui/`) and replace primitives one at a time.
- Keep touch targets at least 44px and check every screen at 390px wide.
- Receipt files go browser → storage through signed links (`Storage` in `apps/api/src/lib/storage.ts`); the API only signs, checks (`head`) and records them. Don't stream file bytes through the API in s3 mode.
- The service worker (`apps/web/public/sw.js`) must never cache `/api/*`. Bump its `VERSION` when changing what it caches.
