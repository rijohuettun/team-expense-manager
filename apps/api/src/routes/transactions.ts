import type { FastifyInstance } from "fastify";
import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import {
  transactionCreateSchema,
  transactionQuerySchema,
  transactionUpdateSchema,
  type TransactionListDTO,
} from "@tem/shared";
import { z } from "zod";
import type { DB } from "../db/index.js";
import { categories, projects, transactions, users } from "../db/schema.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { toTransactionDTO } from "../lib/dto.js";
import { assertProjectOpen, getLiveProject } from "../lib/projects.js";
import { entryConditions, selectTransactionRows, sumReceived, sumSpent } from "../lib/queries.js";

const idParam = z.object({ id: z.uuid() });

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
    return {
      items: rows.map((r) => toTransactionDTO(r, req.authUser)),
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
    return { transaction: toTransactionDTO(row, req.authUser) };
  });

  /** Admin and members can record debits (expenses) and credits (client payments) on active projects. */
  app.post("/", { preHandler: app.authenticate }, async (req, reply) => {
    const input = transactionCreateSchema.parse(req.body);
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
    const existing = await loadEditable(db, id, req.authUser);

    if (existing.type === "debit") {
      if (input.receivedFrom !== undefined) throw badRequest("not_for_debit", "Expenses don't have a payer");
      if (input.categoryId) await assertCategoryUsable(db, input.categoryId);
    } else if (input.categoryId !== undefined) {
      throw badRequest("not_for_credit", "Client payments don't have a category");
    }
    await db.update(transactions).set(input).where(eq(transactions.id, id));
    const [row] = await selectTransactionRows(db, eq(transactions.id, id));
    return { transaction: toTransactionDTO(row!, req.authUser) };
  });

  app.delete("/:id", { preHandler: app.authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    await loadEditable(db, id, req.authUser);
    await db.update(transactions).set({ deletedAt: sql`now()` }).where(eq(transactions.id, id));
    return { ok: true };
  });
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
