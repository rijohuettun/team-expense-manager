import { buildApp } from "./app.js";
import { createDb, runMigrations } from "./db/index.js";
import { loadEnv } from "./env.js";
import { purgeDeletedProjects } from "./lib/projects.js";

const env = loadEnv();
const { db, pool } = createDb(env.DATABASE_URL);

if (env.RUN_MIGRATIONS) await runMigrations(db);

const app = await buildApp({ db, env });

async function purge() {
  try {
    const removed = await purgeDeletedProjects(db, app.storage);
    if (removed.length) app.log.info({ removed }, "Purged projects deleted more than 30 days ago");
  } catch (err) {
    app.log.error(err, "Project purge failed");
  }
}
await purge();
const purgeTimer = setInterval(purge, 6 * 60 * 60 * 1000);

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`);
  clearInterval(purgeTimer);
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await app.listen({ host: env.HOST, port: env.PORT });
