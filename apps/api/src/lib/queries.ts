import { and, desc, eq, gte, ilike, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import type { DB } from "../db/index.js";
import { categories, projects, transactions, users } from "../db/schema.js";
import type { TransactionRow } from "./dto.js";

export interface EntryFilter {
  projectId?: string;
  /** Limit to active projects when no projectId is given (dashboard default). */
  activeProjectsOnly?: boolean;
  type?: "debit" | "credit";
  userId?: string;
  categoryId?: string;
  from?: string;
  to?: string;
  q?: string;
}

/** Conditions shared by lists, totals and the dashboard. Expects transactions joined to projects. */
export function entryConditions(f: EntryFilter): SQL | undefined {
  const c: (SQL | undefined)[] = [isNull(transactions.deletedAt), isNull(projects.deletedAt)];
  if (f.projectId) c.push(eq(transactions.projectId, f.projectId));
  else if (f.activeProjectsOnly) c.push(eq(projects.status, "active"));
  if (f.type) c.push(eq(transactions.type, f.type));
  if (f.userId) c.push(eq(transactions.userId, f.userId));
  if (f.categoryId) c.push(eq(transactions.categoryId, f.categoryId));
  if (f.from) c.push(gte(transactions.entryDate, f.from));
  if (f.to) c.push(lte(transactions.entryDate, f.to));
  if (f.q) {
    const like = `%${f.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    c.push(or(ilike(transactions.description, like), ilike(transactions.receivedFrom, like)));
  }
  return and(...c);
}

export const transactionRowFields = {
  id: transactions.id,
  type: transactions.type,
  amountPaise: transactions.amountPaise,
  entryDate: transactions.entryDate,
  description: transactions.description,
  receivedFrom: transactions.receivedFrom,
  createdAt: transactions.createdAt,
  updatedAt: transactions.updatedAt,
  projectId: projects.id,
  projectName: projects.name,
  projectStatus: projects.status,
  userId: users.id,
  userName: users.name,
  categoryId: categories.id,
  categoryName: categories.name,
};

export function selectTransactionRows(db: DB, where: SQL | undefined) {
  return db
    .select(transactionRowFields)
    .from(transactions)
    .innerJoin(projects, eq(projects.id, transactions.projectId))
    .innerJoin(users, eq(users.id, transactions.userId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(where)
    .orderBy(desc(transactions.entryDate), desc(transactions.createdAt))
    .$dynamic();
}

export type { TransactionRow };

export const sumReceived = sql<string>`coalesce(sum(${transactions.amountPaise}) filter (where ${transactions.type} = 'credit'), 0)`;
export const sumSpent = sql<string>`coalesce(sum(${transactions.amountPaise}) filter (where ${transactions.type} = 'debit'), 0)`;
export const countDebits = sql<string>`count(*) filter (where ${transactions.type} = 'debit')`;
export const countCredits = sql<string>`count(*) filter (where ${transactions.type} = 'credit')`;
