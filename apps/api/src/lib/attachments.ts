import { and, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { RECYCLE_BIN_DAYS, type AttachmentDTO } from "@tem/shared";
import type { DB } from "../db/index.js";
import { attachments, projects, transactions, type Attachment } from "../db/schema.js";
import type { Storage } from "./storage.js";

export async function toAttachmentDTOs(storage: Storage, rows: Attachment[]): Promise<AttachmentDTO[]> {
  return Promise.all(
    rows.map(async (a) => ({
      id: a.id,
      fileName: a.fileName,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      url: await storage.viewUrl(a.storageKey, { fileName: a.fileName || "file", contentType: a.mimeType }),
      createdAt: a.createdAt.toISOString(),
    })),
  );
}

/** Attachment counts per transaction, for list badges. */
export async function attachmentCounts(db: DB, transactionIds: string[]): Promise<Map<string, number>> {
  if (transactionIds.length === 0) return new Map();
  const rows = await db
    .select({ id: attachments.transactionId, n: sql<number>`count(*)::int` })
    .from(attachments)
    .where(inArray(attachments.transactionId, transactionIds))
    .groupBy(attachments.transactionId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

/**
 * Files to delete from storage before their rows disappear: entries of projects about to be purged,
 * and entries deleted more than 30 days ago.
 */
export async function purgeAttachmentFiles(db: DB, storage: Storage, cutoff: Date): Promise<number> {
  const fromPurgedProjects = db
    .select({ id: transactions.id })
    .from(transactions)
    .innerJoin(projects, eq(projects.id, transactions.projectId))
    .where(lt(projects.deletedAt, cutoff));
  const fromDeletedEntries = db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(isNotNull(transactions.deletedAt), lt(transactions.deletedAt, cutoff)));
  const doomed = await db
    .select({ id: attachments.id, key: attachments.storageKey })
    .from(attachments)
    .where(sql`${attachments.transactionId} in (${fromPurgedProjects}) or ${attachments.transactionId} in (${fromDeletedEntries})`);
  if (doomed.length === 0) return 0;
  await storage.remove(doomed.map((d) => d.key));
  await db.delete(attachments).where(inArray(attachments.id, doomed.map((d) => d.id)));
  return doomed.length;
}

export const recycleCutoff = (now = new Date()) => new Date(now.getTime() - RECYCLE_BIN_DAYS * 24 * 60 * 60 * 1000);
