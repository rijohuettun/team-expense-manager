import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  /** Set to false only for local http development. */
  COOKIE_SECURE: bool.default(true),
  SESSION_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  /** Standard package: 1 admin + 4 members. */
  SEAT_LIMIT: z.coerce.number().int().min(1).default(5),
  RUN_MIGRATIONS: bool.default(true),
  TRUST_PROXY: bool.default(true),
  /** Public URL of the app, used in emailed links, e.g. https://expenses.example.com */
  APP_URL: z.string().url().optional(),
  /** Shown on reports. */
  COMPANY_NAME: z.string().default("Team Expenses"),

  /** Where receipt photos live: "s3" (Cloudflare R2 or any S3-compatible bucket) or "local" (server disk). */
  STORAGE_DRIVER: z.enum(["s3", "local"]).default("local"),
  STORAGE_DIR: z.string().default("./data/uploads"),
  /** Path the browser uses to reach this API (the web app proxies /api to it). */
  PUBLIC_API_PREFIX: z.string().default("/api"),
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool.default(false),

  /** Password-reset emails: leave RESEND_API_KEY empty to keep resets admin-only. */
  RESEND_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  /** Development only: print emails to the API log instead of sending them. */
  MAIL_LOG: bool.default(false),

  /** First-run admin, created by the seed only when no admin exists. */
  ADMIN_NAME: z.string().default("Admin"),
  ADMIN_EMAIL: z.string().optional(),
  ADMIN_PASSWORD: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

function checkCombinations(env: Env): string[] {
  const problems: string[] = [];
  if (env.STORAGE_DRIVER === "s3") {
    for (const k of ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const) {
      if (!env[k]) problems.push(`  ${k}: required when STORAGE_DRIVER=s3`);
    }
  }
  if (env.MAIL_LOG && env.NODE_ENV === "production") problems.push("  MAIL_LOG: development only; set RESEND_API_KEY to send real emails");
  if (env.MAIL_LOG && !env.APP_URL) problems.push("  APP_URL: required when MAIL_LOG is set (used in reset links)");
  if (env.RESEND_API_KEY) {
    if (!env.MAIL_FROM) problems.push("  MAIL_FROM: required when RESEND_API_KEY is set");
    if (!env.APP_URL) problems.push("  APP_URL: required when RESEND_API_KEY is set (used in reset links)");
  }
  return problems;
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // An empty line in .env (KEY=) means "not set", not an empty value.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment:\n${lines.join("\n")}`);
  }
  const problems = checkCombinations(parsed.data);
  if (problems.length) throw new Error(`Invalid environment:\n${problems.join("\n")}`);
  return parsed.data;
}
