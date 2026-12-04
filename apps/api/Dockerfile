# syntax=docker/dockerfile:1
# Build context: repository root.  docker build -f apps/api/Dockerfile .
FROM node:26-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build -w @tem/api

FROM node:26-alpine AS prod-deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --omit=dev -w @tem/api --no-audit --no-fund

FROM node:26-alpine
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S app && adduser -S app -G app
COPY --from=prod-deps /repo/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./apps/api/dist
COPY --from=build /repo/apps/api/drizzle ./apps/api/drizzle
# Report fonts (Carlito, SIL Open Font License; see assets/fonts/OFL.txt)
COPY --from=build /repo/apps/api/assets ./apps/api/assets
# Receipt files with STORAGE_DRIVER=local (a named volume is mounted here)
RUN mkdir -p /app/data/uploads && chown -R app:app /app/data
USER app
EXPOSE 4000
# Runs pending migrations on start (RUN_MIGRATIONS=true), then serves the API.
CMD ["node", "apps/api/dist/server.js"]
