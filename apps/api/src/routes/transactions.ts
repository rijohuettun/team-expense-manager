import type { FastifyInstance } from "fastify";
import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import {
  MAX_ATTACHMENTS_PER_ENTRY,
  MAX_ATTACHMENT_BYTES,
  attachmentConfirmSchema,
  attachmentUploadSchema,
  type UploadTargetDTO,
  transactionCreateSchema,
  transactionQuerySchema,
  transactionUpdateSchema,
  type TransactionListDTO,
} from "@tem/shared";
import { z } from "zod";
import type { DB } from "../db/index.js";
import { randomUUID } from "node:crypto";
import { attachments, categories, projects, transactions, users } from "../db/schema.js";
import { attachmentCounts, toAttachmentDTOs } from "../lib/attachments.js";
import { assertNotFuture } from "../lib/dates.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { toTransactionDTO } from "../lib/dto.js";
import { assertProjectOpen, getLiveProject } from "../lib/projects.js";
import { entryConditions, selectTransactionRows, sumReceived, sumSpent } from "../lib/queries.js";

const idParam = z.object({ id: z.uuid() });
const attachmentParam = z.object({ id: z.uuid(), attachmentId: z.uuid() });
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

async function assertCategoryUsable(db: DB, categoryId: string) {
  const [cat] = await db.select().from(categories).where(eq(categories.id, categoryId)).limit(1);
  if (!cat) throw badRequest("unknown_category", "Pick a category");
  if (cat.isHidden) throw badRequest("hidden_category", `${cat.name} is no longer used for new entries`);
}

export async function transactionRoutes(app: FastifyInstance) {
  const { db } = app;

  app.get("/", { preHandler: app.authenticate }, async (req): Promise<TransactionListDTO> => {
    const query = transactionQuerySchema.parse(req.query);
    const where = entryConditions(query);
    const [rows, [agg], byUser] = await Promise.all([
      selectTransactionRows(db, where)
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      db
        .select({ total: count(), received: sumReceived, spent: sumSpent })
        .from(transactions)
        .innerJoin(projects, eq(projects.id, transactions.projectId))
        .where(where),
      db
        .select({ userId: users.id, name: users.name, spent: sumSpent })
        .from(transactions)
        .innerJoin(projects, eq(projects.id, transactions.projectId))
        .innerJoin(users, eq(users.id, transactions.userId))
        .where(where)
        .groupBy(users.id, users.name)
        .orderBy(desc(sumSpent)),
    ]);
    const received = Number(agg?.received ?? 0);
    const spent = Number(agg?.spent ?? 0);
    const counts = await attachmentCounts(db, rows.map((r) => r.id));
    return {
      items: rows.map((r) => toTransactionDTO(r, req.authUser, counts.get(r.id) ?? 0)),
      total: Number(agg?.total ?? 0),
      page: query.page,
      pageSize: query.pageSize,
      totals: { receivedPaise: received, spentPaise: spent, netPaise: received - spent },
      spentByUser: byUser
        .map((u) => ({ userId: u.userId, name: u.name, spentPaise: Number(u.spent) }))
        .filter((u) => u.spentPaise > 0),
    };
  });

  app.get("/:id", { preHandler: app.authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    const [row] = await selectTransactionRows(db, and(eq(transactions.id, id), isNull(transactions.deletedAt), isNull(projects.deletedAt)));
    if (!row) throw notFound("Entry");
    const files = await db.select().from(attachments).where(eq(attachments.transactionId, id)).orderBy(attachments.createdAt);
    return {
      transaction: {
        ...toTransactionDTO(row, req.authUser, files.length),
        attachments: await toAttachmentDTOs(app.storage, files),
      },
    };
  });

  /** Admin and members can record debits (expenses) and credits (client payments) on active projects. */
  app.post("/", { preHandler: app.authenticate }, async (req, reply) => {
    const input = transactionCreateSchema.parse(req.body);
    assertNotFuture(input.entryDate);
    const project = await getLiveProject(db, input.projectId);
    assertProjectOpen(project);

    let values: typeof transactions.$inferInsert;
    if (input.type === "debit") {
      await assertCategoryUsable(db, input.categoryId);
      values = { ...input, userId: req.authUser.id, receivedFrom: null };
    } else {
      const receivedFrom = input.receivedFrom?.trim() || project.clientName || null;
      values = { ...input, receivedFrom, userId: req.authUser.id, categoryId: null };
    }
    const [created] = await db.insert(transactions).values(values).returning({ id: transactions.id });
    const [row] = await selectTransactionRows(db, eq(transactions.id, created!.id));
    reply.status(201);
    return { transaction: toTransactionDTO(row!, req.authUser) };
  });

  /** The person who recorded an entry, or the admin, can change it while its project is active. */
  app.patch("/:id", { preHandler: app.authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = transactionUpdateSchema.parse(req.body);
    if (input.entryDate) assertNotFuture(input.entryDate);
    const existing = await loadEditable(db, id, req.authUser);

    if (existing.type === "debit") {
      if (input.receivedFrom !== undefined) throw badRequest("not_for_debit", "Expenses don't have a payer");
      if (input.categoryId) await assertCategoryUsable(db, input.categoryId);
    } else if (input.categoryId !== undefined) {
      throw badRequest("not_for_credit", "Client payments don't have a category");
    }
    await db.update(transactions).set(input).where(eq(transactions.id, id));
    const [row] = await selectTransactionRows(db, eq(transactions.id, id));
    const counts = await attachmentCounts(db, [id]);
    return { transaction: toTransactionDTO(row!, req.authUser, counts.get(id) ?? 0) };
  });

  app.delete("/:id", { preHandler: app.authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    await loadEditable(db, id, req.authUser);
    await db.update(transactions).set({ deletedAt: sql`now()` }).where(eq(transactions.id, id));
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Receipt photos (debits) and payment proof (credits).
  // 1. ask for an upload link, 2. PUT the file to it, 3. confirm so it is attached.
  // -------------------------------------------------------------------------

  app.post("/:id/attachments/upload-url", { preHandler: app.authenticate }, async (req): Promise<UploadTargetDTO> => {
    const { id } = idParam.parse(req.params);
    const input = attachmentUploadSchema.parse(req.body);
    await loadEditable(db, id, req.authUser);
    await assertRoomForAnother(db, id);
    const key = `entries/${id}/${randomUUID()}.${EXT[input.contentType]}`;
    return { key, ...(await app.storage.uploadTarget(key, input.contentType)) };
  });

  app.post("/:id/attachments", { preHandler: app.authenticate }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const input = attachmentConfirmSchema.parse(req.body);
    await loadEditable(db, id, req.authUser);
    if (!input.key.startsWith(`entries/${id}/`)) throw badRequest("wrong_key", "That file belongs to another entry");
    await assertRoomForAnother(db, id);
    const stored = await app.storage.head(input.key);
    if (!stored) throw badRequest("not_uploaded", "The file didn't finish uploading. Try again");
    const mimeType = stored.contentType.split(";")[0]!.trim();
    if (stored.size > MAX_ATTACHMENT_BYTES || !EXT[mimeType]) {
      await app.storage.remove([input.key]);
      throw badRequest("bad_file", "Use a JPG, PNG or WebP photo, or a PDF, of 10 MB or less");
    }
    const [row] = await db
      .insert(attachments)
      .values({ transactionId: id, storageKey: input.key, fileName: input.fileName, mimeType, sizeBytes: stored.size, uploadedBy: req.authUser.id })
      .onConflictDoNothing()
      .returning();
    if (!row) throw badRequest("already_attached", "That file is already attached");
    reply.status(201);
    const [dto] = await toAttachmentDTOs(app.storage, [row]);
    return { attachment: dto };
  });

  app.delete("/:id/attachments/:attachmentId", { preHandler: app.authenticate }, async (req) => {
    const { id, attachmentId } = attachmentParam.parse(req.params);
    await loadEditable(db, id, req.authUser);
    const [row] = await db
      .delete(attachments)
      .where(and(eq(attachments.id, attachmentId), eq(attachments.transactionId, id)))
      .returning();
    if (!row) throw notFound("Attachment");
    await app.storage.remove([row.storageKey]);
    return { ok: true };
  });
}

async function assertRoomForAnother(db: DB, transactionId: string) {
  const [{ n } = { n: 0 }] = await db
    .select({ n: count() })
    .from(attachments)
    .where(eq(attachments.transactionId, transactionId));
  if (n >= MAX_ATTACHMENTS_PER_ENTRY) {
    throw badRequest("too_many_files", `An entry can have up to ${MAX_ATTACHMENTS_PER_ENTRY} files`);
  }
}

async function loadEditable(db: DB, id: string, viewer: { id: string; role: string }) {
  const [t] = await db
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, id), isNull(transactions.deletedAt)))
    .limit(1);
  if (!t) throw notFound("Entry");
  if (viewer.role !== "admin" && t.userId !== viewer.id) {
    throw forbidden("Only the person who recorded this entry, or the admin, can change it");
  }
  assertProjectOpen(await getLiveProject(db, t.projectId));
  return t;
}
