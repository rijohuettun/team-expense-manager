import type { FastifyInstance } from "fastify";
import { and, asc, count, eq, isNull } from "drizzle-orm";
import { categoryCreateSchema, categoryUpdateSchema, type CategoryDTO } from "@tem/shared";
import { z } from "zod";
import { categories, transactions } from "../db/schema.js";
import { notFound } from "../lib/errors.js";

const idParam = z.object({ id: z.uuid() });

export async function categoryRoutes(app: FastifyInstance) {
  const { db } = app;

  /** Members see the categories they can pick; the admin also sees hidden ones and usage counts. */
  app.get("/", { preHandler: app.authenticate }, async (req) => {
    const isAdmin = req.authUser.role === "admin";
    const usage = db
      .select({ categoryId: transactions.categoryId, n: count().as("n") })
      .from(transactions)
      .where(isNull(transactions.deletedAt))
      .groupBy(transactions.categoryId)
      .as("usage");
    const rows = await db
      .select({ id: categories.id, name: categories.name, isHidden: categories.isHidden, n: usage.n })
      .from(categories)
      .leftJoin(usage, eq(usage.categoryId, categories.id))
      .where(isAdmin ? undefined : eq(categories.isHidden, false))
      .orderBy(asc(categories.isHidden), asc(categories.name));
    const items: CategoryDTO[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      isHidden: r.isHidden,
      ...(isAdmin ? { usageCount: Number(r.n ?? 0) } : {}),
    }));
    return { items };
  });

  app.post("/", { preHandler: app.requireAdmin }, async (req, reply) => {
    const { name } = categoryCreateSchema.parse(req.body);
    const [row] = await db.insert(categories).values({ name }).returning();
    reply.status(201);
    return { category: { id: row!.id, name: row!.name, isHidden: row!.isHidden } };
  });

  /** Rename, or hide from new entries. Categories in use are never deleted, so old reports stay correct. */
  app.patch("/:id", { preHandler: app.requireAdmin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = categoryUpdateSchema.parse(req.body);
    const [row] = await db.update(categories).set(input).where(and(eq(categories.id, id))).returning();
    if (!row) throw notFound("Category");
    return { category: { id: row.id, name: row.name, isHidden: row.isHidden } };
  });
}
