import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { existsSync } from "node:fs";
import pg from "pg";
import * as schema from "./schema.js";

export type DB = NodePgDatabase<typeof schema>;

export function createDb(databaseUrl: string): { db: DB; pool: pg.Pool } {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });
  const db = drizzle(pool, { schema, casing: "snake_case" });
  return { db, pool };
}

/** Migrations live in apps/api/drizzle; the Docker image copies them next to dist/. */
export function migrationsFolder(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // src/db -> ../../drizzle ; dist -> ../drizzle
  const candidates = [path.resolve(here, "../../drizzle"), path.resolve(here, "../drizzle")];
  return process.env.MIGRATIONS_DIR ?? candidates.find((p) => existsSync(path.join(p, "meta"))) ?? candidates[0]!;
}

export async function runMigrations(db: DB, folder = migrationsFolder()): Promise<void> {
  await migrate(db, { migrationsFolder: folder });
}

export { schema };
