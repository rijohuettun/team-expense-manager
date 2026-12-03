import { and, eq, isNotNull, isNull, lt, sql, count } from "drizzle-orm";
import { RECYCLE_BIN_DAYS, type ProjectDTO } from "@tem/shared";
import type { DB } from "../db/index.js";
import { projects, transactions, type Project } from "../db/schema.js";
import { conflict, notFound } from "./errors.js";
import { purgeAttachmentFiles, recycleCutoff } from "./attachments.js";
import type { Storage } from "./storage.js";

/** Per-project money totals over live (not deleted) entries. */
export function projectTotalsSubquery(db: DB) {
  return db
    .select({
      projectId: transactions.projectId,
      receivedPaise: sql<string>`coalesce(sum(${transactions.amountPaise}) filter (where ${transactions.type} = 'credit'), 0)`.as("received_paise"),
      spentPaise: sql<string>`coalesce(sum(${transactions.amountPaise}) filter (where ${transactions.type} = 'debit'), 0)`.as("spent_paise"),
      entryCount: count().as("entry_count"),
    })
    .from(transactions)
    .where(isNull(transactions.deletedAt))
    .groupBy(transactions.projectId)
    .as("totals");
}

export function toProjectDTO(
  p: Project,
  t: { receivedPaise: string | number | null; spentPaise: string | number | null; entryCount: number | null } | null,
): ProjectDTO {
  const received = Number(t?.receivedPaise ?? 0);
  const spent = Number(t?.spentPaise ?? 0);
  return {
    id: p.id,
    name: p.name,
    siteAddress: p.siteAddress,
    clientName: p.clientName,
    startDate: p.startDate,
    status: p.status,
    closedAt: p.closedAt?.toISOString() ?? null,
    receivedPaise: received,
    spentPaise: spent,
    netPaise: received - spent,
    entryCount: Number(t?.entryCount ?? 0),
  };
}

/** A project that exists and is not in the recycle bin. */
export async function getLiveProject(db: DB, id: string): Promise<Project> {
  const [p] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), isNull(projects.deletedAt)))
    .limit(1);
  if (!p) throw notFound("Project");
  return p;
}

/** Entries can only be added or changed on active projects. */
export function assertProjectOpen(p: Project) {
  if (p.status !== "active") {
    throw conflict("project_closed", `${p.name} is closed. Reopen it to add or change entries`);
  }
}

/**
 * Permanently removes projects that have been in the recycle bin for more than 30 days, and entries
 * deleted more than 30 days ago, together with their files in storage.
 */
export async function purgeDeletedProjects(db: DB, storage?: Storage, now = new Date()): Promise<string[]> {
  const cutoff = recycleCutoff(now);
  if (storage) await purgeAttachmentFiles(db, storage, cutoff);
  const removed = await db
    .delete(projects)
    .where(lt(projects.deletedAt, cutoff))
    .returning({ id: projects.id });
  await db.delete(transactions).where(and(isNotNull(transactions.deletedAt), lt(transactions.deletedAt, cutoff)));
  return removed.map((r) => r.id);
}
