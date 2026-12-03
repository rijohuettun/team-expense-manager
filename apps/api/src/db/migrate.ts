/** Applies pending migrations from apps/api/drizzle. The API also does this on start (RUN_MIGRATIONS=true). */
import { createDb, runMigrations } from "./index.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const { db, pool } = createDb(url);
await runMigrations(db);
await pool.end();
console.log("Migrations applied");
