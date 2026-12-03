import type { FastifyInstance } from "fastify";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { dashboardQuerySchema, type DashboardDTO } from "@tem/shared";
import { categories, projects, transactions, users } from "../db/schema.js";
import { toTransactionDTO } from "../lib/dto.js";
import { attachmentCounts } from "../lib/attachments.js";
import { getLiveProject } from "../lib/projects.js";
import { countCredits, countDebits, entryConditions, selectTransactionRows, sumReceived, sumSpent } from "../lib/queries.js";

/** "2026-11" for the month `offset` months before the month of `anchor`. */
function monthKey(anchor: Date, offset: number): string {
  const d = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - offset, 1));
  return d.toISOString().slice(0, 7);
}

export async function dashboardRoutes(app: FastifyInstance) {
  const { db } = app;

  app.get("/", { preHandler: app.authenticate }, async (req): Promise<DashboardDTO> => {
    const q = dashboardQuerySchema.parse(req.query);
    if (q.projectId) await getLiveProject(db, q.projectId);

    const scope = { projectId: q.projectId, activeProjectsOnly: !q.projectId };
    const inRange = entryConditions({ ...scope, from: q.from, to: q.to });
    const debitsInRange = entryConditions({ ...scope, from: q.from, to: q.to, type: "debit" });

    const anchor = q.to ? new Date(`${q.to}T00:00:00Z`) : new Date();
    const months = Array.from({ length: 6 }, (_, i) => monthKey(anchor, 5 - i));
    const monthExpr = sql<string>`to_char(${transactions.entryDate}, 'YYYY-MM')`;
    const sixMonths = and(
      entryConditions({ ...scope, to: q.to }),
      gte(transactions.entryDate, `${months[0]}-01`),
    );

    const [[totals], byPerson, byCategory, byMonth, recent] = await Promise.all([
      db
        .select({ received: sumReceived, spent: sumSpent, debits: countDebits, credits: countCredits })
        .from(transactions)
        .innerJoin(projects, eq(projects.id, transactions.projectId))
        .where(inRange),
      db
        .select({ userId: users.id, name: users.name, spent: sumSpent })
        .from(transactions)
        .innerJoin(projects, eq(projects.id, transactions.projectId))
        .innerJoin(users, eq(users.id, transactions.userId))
        .where(debitsInRange)
        .groupBy(users.id, users.name)
        .orderBy(desc(sumSpent)),
      db
        .select({ categoryId: categories.id, name: categories.name, spent: sumSpent })
        .from(transactions)
        .innerJoin(projects, eq(projects.id, transactions.projectId))
        .innerJoin(categories, eq(categories.id, transactions.categoryId))
        .where(debitsInRange)
        .groupBy(categories.id, categories.name)
        .orderBy(desc(sumSpent)),
      db
        .select({ month: monthExpr, received: sumReceived, spent: sumSpent })
        .from(transactions)
        .innerJoin(projects, eq(projects.id, transactions.projectId))
        .where(sixMonths)
        .groupBy(monthExpr),
      selectTransactionRows(db, inRange).limit(6),
    ]);

    const counts = await attachmentCounts(db, recent.map((r) => r.id));
    const received = Number(totals?.received ?? 0);
    const spent = Number(totals?.spent ?? 0);
    const monthMap = new Map(byMonth.map((m) => [m.month, m]));
    return {
      scope: { projectId: q.projectId ?? null, from: q.from ?? null, to: q.to ?? null },
      totals: {
        receivedPaise: received,
        spentPaise: spent,
        netPaise: received - spent,
        debitCount: Number(totals?.debits ?? 0),
        creditCount: Number(totals?.credits ?? 0),
      },
      byPerson: byPerson.map((r) => ({ userId: r.userId, name: r.name, spentPaise: Number(r.spent) })),
      byCategory: byCategory.map((r) => ({ categoryId: r.categoryId, name: r.name, spentPaise: Number(r.spent) })),
      byMonth: months.map((m) => ({
        month: m,
        receivedPaise: Number(monthMap.get(m)?.received ?? 0),
        spentPaise: Number(monthMap.get(m)?.spent ?? 0),
      })),
      recent: recent.map((r) => toTransactionDTO(r, req.authUser, counts.get(r.id) ?? 0)),
    };
  });
}
