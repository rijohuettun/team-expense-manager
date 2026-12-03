import { describe, expect, it } from "vitest";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { loadEnv } from "../src/env.js";
import { s3Storage } from "../src/lib/storage.js";

/**
 * Runs against any S3-compatible endpoint, e.g. a local mock:
 *   moto_server -p 9010 &  S3_TEST_ENDPOINT=http://127.0.0.1:9010 npm test -w @tem/api
 * Skipped when S3_TEST_ENDPOINT is not set.
 */
const endpoint = process.env.S3_TEST_ENDPOINT;

describe.skipIf(!endpoint)("S3 / R2 storage driver", () => {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: "postgres://unused",
    JWT_SECRET: "test-secret-test-secret-test-secret-123",
    STORAGE_DRIVER: "s3",
    S3_ENDPOINT: endpoint ?? "http://127.0.0.1:1",
    S3_REGION: "us-east-1",
    S3_BUCKET: `tem-test-${Date.now()}`,
    S3_ACCESS_KEY_ID: "test",
    S3_SECRET_ACCESS_KEY: "test",
    S3_FORCE_PATH_STYLE: "true",
  });

  it("uploads with a presigned PUT, checks it, serves it and deletes it", async () => {
    const raw = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: true,
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
    });
    await raw.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET! }));
    const storage = s3Storage(env);
    const key = "entries/abc/receipt.jpg";
    const body = Buffer.from("not really a jpeg, but the bytes round-trip");

    expect(await storage.head(key)).toBeNull();
    const target = await storage.uploadTarget(key, "image/jpeg");
    const put = await fetch(target.url, { method: "PUT", headers: target.headers, body });
    expect(put.status).toBe(200);

    expect(await storage.head(key)).toEqual({ size: body.length, contentType: "image/jpeg" });
    const view = await fetch(await storage.viewUrl(key, { fileName: "Cement bill.jpg", contentType: "image/jpeg" }));
    expect(view.status).toBe(200);
    expect(view.headers.get("content-disposition")).toBe('inline; filename="Cement bill.jpg"');
    expect(Buffer.from(await view.arrayBuffer()).equals(body)).toBe(true);

    await storage.remove([key]);
    expect(await storage.head(key)).toBeNull();
  });
});
