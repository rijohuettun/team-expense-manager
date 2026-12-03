import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { DeleteObjectsCommand, HeadObjectCommand, PutObjectCommand, GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Env } from "../env.js";

export interface UploadTarget {
  url: string;
  method: "PUT";
  headers: Record<string, string>;
}

export interface StoredObject {
  size: number;
  contentType: string;
}

/** Receipt files. The browser uploads and views them directly through short-lived signed links. */
export interface Storage {
  readonly driver: "s3" | "local";
  uploadTarget(key: string, contentType: string): Promise<UploadTarget>;
  viewUrl(key: string, opts: { fileName: string; contentType: string }): Promise<string>;
  head(key: string): Promise<StoredObject | null>;
  remove(keys: string[]): Promise<void>;
}

const UPLOAD_TTL_SECONDS = 15 * 60;
const VIEW_TTL_SECONDS = 15 * 60;

const contentDisposition = (fileName: string) => {
  const safe = fileName.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
  return `inline; filename="${safe}"`;
};

// ---------------------------------------------------------------------------
// S3-compatible (Cloudflare R2, MinIO, Oracle Object Storage, AWS S3)
// ---------------------------------------------------------------------------

export function s3Storage(env: Env): Storage {
  const client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! },
  });
  const Bucket = env.S3_BUCKET!;
  return {
    driver: "s3",
    async uploadTarget(key, contentType) {
      const url = await getSignedUrl(client, new PutObjectCommand({ Bucket, Key: key, ContentType: contentType }), {
        expiresIn: UPLOAD_TTL_SECONDS,
      });
      return { url, method: "PUT", headers: { "content-type": contentType } };
    },
    async viewUrl(key, { fileName, contentType }) {
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key: key,
          ResponseContentType: contentType,
          ResponseContentDisposition: contentDisposition(fileName),
        }),
        { expiresIn: VIEW_TTL_SECONDS },
      );
    },
    async head(key) {
      try {
        const r = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { size: r.ContentLength ?? 0, contentType: r.ContentType ?? "application/octet-stream" };
      } catch (err) {
        const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
        if (status === 404) return null;
        throw err;
      }
    },
    async remove(keys) {
      for (let i = 0; i < keys.length; i += 1000) {
        const chunk = keys.slice(i, i + 1000);
        if (chunk.length) {
          await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: chunk.map((Key) => ({ Key })), Quiet: true } }));
        }
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Local disk: files under STORAGE_DIR, served by this API through HMAC-signed links
// ---------------------------------------------------------------------------

export interface LocalStorage extends Storage {
  readonly driver: "local";
  verify(params: { key: string; exp: string; op: string; ct: string; sig: string }): boolean;
  pathFor(key: string): string;
  write(key: string, body: Buffer, contentType: string): Promise<void>;
}

export function localStorage(env: Env): LocalStorage {
  const root = path.resolve(env.STORAGE_DIR);
  const secret = createHmac("sha256", env.JWT_SECRET).update("file-links").digest();
  const sign = (op: string, key: string, exp: string, ct: string) =>
    createHmac("sha256", secret).update(`${op}\n${key}\n${exp}\n${ct}`).digest("base64url");
  const link = (route: string, op: string, key: string, ct: string, ttl: number, extra: Record<string, string> = {}) => {
    const exp = String(Math.floor(Date.now() / 1000) + ttl);
    const q = new URLSearchParams({ key, exp, ct, sig: sign(op, key, exp, ct), ...extra });
    return `${env.PUBLIC_API_PREFIX}/files/${route}?${q.toString()}`;
  };
  const pathFor = (key: string) => {
    const full = path.resolve(root, key);
    if (!full.startsWith(root + path.sep)) throw new Error("Bad storage key");
    return full;
  };
  const metaPath = (key: string) => `${pathFor(key)}.meta.json`;

  return {
    driver: "local",
    async uploadTarget(key, contentType) {
      return { url: link("upload", "put", key, contentType, UPLOAD_TTL_SECONDS), method: "PUT", headers: { "content-type": contentType } };
    },
    async viewUrl(key, { fileName, contentType }) {
      return link("view", "get", key, contentType, VIEW_TTL_SECONDS, { name: fileName.slice(0, 120) });
    },
    async head(key) {
      try {
        const s = await stat(pathFor(key));
        const meta = JSON.parse(await readFile(metaPath(key), "utf8"));
        return { size: s.size, contentType: String(meta.contentType) };
      } catch {
        return null;
      }
    },
    async remove(keys) {
      await Promise.all(keys.flatMap((k) => [rm(pathFor(k), { force: true }), rm(metaPath(k), { force: true })]));
    },
    verify({ key, exp, op, ct, sig }) {
      if (!/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000) return false;
      const expected = Buffer.from(sign(op, key, exp, ct));
      const given = Buffer.from(sig);
      return expected.length === given.length && timingSafeEqual(expected, given);
    },
    pathFor,
    async write(key, body, contentType) {
      const file = pathFor(key);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, body);
      await writeFile(metaPath(key), JSON.stringify({ contentType }));
    },
  };
}

export function createStorage(env: Env): Storage {
  return env.STORAGE_DRIVER === "s3" ? s3Storage(env) : localStorage(env);
}

export const isLocal = (s: Storage): s is LocalStorage => s.driver === "local";
