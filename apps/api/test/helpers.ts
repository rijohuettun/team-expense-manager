import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { DEFAULT_CATEGORIES } from "@tem/shared";
import { buildApp } from "../src/app.js";
import { createDb, runMigrations, type DB } from "../src/db/index.js";
import { categories, users } from "../src/db/schema.js";
import { loadEnv } from "../src/env.js";
import { hashPassword } from "../src/lib/passwords.js";
import type { Mailer } from "../src/lib/mailer.js";
import type { BreachChecker } from "../src/lib/passwords.js";

export const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres@127.0.0.1:5433/tem_test";
export const ADMIN = { email: "admin@test.local", password: "granite-otter-71" };

export interface Ctx {
  app: FastifyInstance;
  db: DB;
  /** Where the local storage driver keeps files for this run. */
  storageDir: string;
  close: () => Promise<void>;
}

export interface SetupOptions {
  env?: Record<string, string>;
  mailer?: Mailer | null;
  /** Defaults to none, so tests never call the real breach service. */
  breachChecker?: BreachChecker | null;
}

/** Fresh schema, migrations, an admin (no forced password change) and the default categories. */
export async function setup(opts: SetupOptions = {}): Promise<Ctx> {
  const { db, pool } = createDb(TEST_DB);
  await db.execute(sql`drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;`);
  await runMigrations(db);
  await db.insert(users).values({
    name: "Admin",
    email: ADMIN.email,
    role: "admin",
    passwordHash: await hashPassword(ADMIN.password),
  });
  await db.insert(categories).values(DEFAULT_CATEGORIES.map((name) => ({ name })));
  const storageDir = mkdtempSync(path.join(tmpdir(), "tem-files-"));
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: TEST_DB,
    JWT_SECRET: "test-secret-test-secret-test-secret-123",
    COOKIE_SECURE: "false",
    SEAT_LIMIT: "5",
    STORAGE_DRIVER: "local",
    STORAGE_DIR: storageDir,
    ...opts.env,
  });
  const app = await buildApp({ db, env, mailer: opts.mailer ?? null, breachChecker: opts.breachChecker ?? null });
  await app.ready();
  return { app, db, storageDir, close: async () => { await app.close(); await pool.end(); } };
}

export async function login(app: FastifyInstance, email: string, password: string, remoteAddress?: string): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/auth/login", payload: { email, password }, remoteAddress });
  if (res.statusCode !== 200) throw new Error(`login failed ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === "tem_session");
  return `tem_session=${cookie!.value}`;
}

type Method = "GET" | "POST" | "PATCH" | "DELETE" | "PUT";
export function client(app: FastifyInstance, cookie: string) {
  const call = async (method: Method, url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { cookie } });
    const json = String(res.headers["content-type"] ?? "").includes("json");
    return { status: res.statusCode, body: json && res.body ? res.json() : null, res };
  };
  return {
    cookie,
    get: (url: string) => call("GET", url),
    post: (url: string, payload?: unknown) => call("POST", url, payload ?? {}),
    patch: (url: string, payload: unknown) => call("PATCH", url, payload),
    del: (url: string, payload?: unknown) => call("DELETE", url, payload ?? {}),
  };
}
