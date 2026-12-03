import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { z } from "zod";
import { ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES } from "@tem/shared";
import { HttpError } from "../lib/errors.js";
import { isLocal } from "../lib/storage.js";

const linkQuery = z.object({
  key: z.string().min(1).max(300),
  exp: z.string(),
  ct: z.string(),
  sig: z.string(),
  name: z.string().max(200).optional(),
});

/**
 * Only used with STORAGE_DRIVER=local: the signed upload and view links point here.
 * With Cloudflare R2 the browser talks to the bucket directly and these routes stay unused.
 */
export async function fileRoutes(app: FastifyInstance) {
  const storage = app.storage;
  if (!isLocal(storage)) return;

  app.addContentTypeParser([...ATTACHMENT_TYPES], { parseAs: "buffer", bodyLimit: MAX_ATTACHMENT_BYTES }, (_req, body, done) => done(null, body));

  app.put("/upload", { bodyLimit: MAX_ATTACHMENT_BYTES }, async (req, reply) => {
    const q = linkQuery.parse(req.query);
    if (!storage.verify({ ...q, op: "put" })) throw new HttpError(403, "bad_link", "This upload link has expired");
    if (req.headers["content-type"] !== q.ct) throw new HttpError(400, "wrong_type", "File type does not match the upload link");
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) throw new HttpError(400, "empty", "The file is empty");
    await storage.write(q.key, body, q.ct);
    return reply.status(200).send({ ok: true });
  });

  app.get("/view", async (req, reply) => {
    const q = linkQuery.parse(req.query);
    if (!storage.verify({ ...q, op: "get" })) throw new HttpError(403, "bad_link", "This link has expired. Open the entry again");
    const meta = await storage.head(q.key);
    if (!meta) throw new HttpError(404, "not_found", "File not found");
    const safeName = (q.name || "file").replace(/[^\w.\- ]+/g, "_");
    reply
      .header("content-type", meta.contentType)
      .header("content-length", meta.size)
      .header("content-disposition", `inline; filename="${safeName}"`)
      .header("cache-control", "private, max-age=600")
      .header("x-content-type-options", "nosniff");
    return reply.send(createReadStream(storage.pathFor(q.key)));
  });
}
