import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";

const base = { DATABASE_URL: "postgres://x", JWT_SECRET: "test-secret-test-secret-test-secret-123" };

describe("environment", () => {
  it("treats empty KEY= lines as unset", () => {
    const env = loadEnv({ ...base, S3_ENDPOINT: "", APP_URL: "", RESEND_API_KEY: "" });
    expect(env.S3_ENDPOINT).toBeUndefined();
    expect(env.RESEND_API_KEY).toBeUndefined();
  });

  it("needs the bucket settings for the s3 driver", () => {
    expect(() => loadEnv({ ...base, STORAGE_DRIVER: "s3", S3_BUCKET: "b" })).toThrow(/S3_ENDPOINT/);
  });

  it("needs a sender and the app address for Resend", () => {
    expect(() => loadEnv({ ...base, RESEND_API_KEY: "re_x" })).toThrow(/MAIL_FROM[\s\S]*APP_URL/);
  });

  it("never prints emails to the log in production", () => {
    expect(() => loadEnv({ ...base, NODE_ENV: "production", MAIL_LOG: "true", APP_URL: "https://x.in" })).toThrow(/MAIL_LOG/);
  });
});
