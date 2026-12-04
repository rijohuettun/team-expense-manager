import { defineConfig } from "tsup";

export default defineConfig({
  entry: { server: "src/server.ts", seed: "src/db/seed.ts", migrate: "src/db/migrate.ts", "reset-password": "src/db/reset-password.ts" },
  format: ["esm"],
  target: "node22",
  platform: "node",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  // Bundle the shared workspace package (TypeScript source); keep npm dependencies external.
  noExternal: ["@tem/shared"],
});
