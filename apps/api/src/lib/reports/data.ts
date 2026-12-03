import { asc, eq, sql } from "drizzle-orm";
import type { ReportQuery } from "@tem/shared";
import type { DB } from "../../db/index.js";
import { attachments, categories, projects, transactions, users } from "../../db/schema.js";
import { badRequest } from "../errors.js";
import { getLiveProject } from "../projects.js";
import { entryConditions, sumReceived, sumSpent } from "../queries.js";

export interface ReportEntry {
  id: string;
  date: string;
  project: string;
  person: string;
  type: "debit" | "credit";
  category: string;
  receivedFrom: string;
  description: string;
  amountPaise: number;
  files: number;
}

export interface ReportData {
  company: string;
  title: string;
  projectLabel: string;
  periodLabel: string;
  generatedLabel: string;
  from: string;
  to: string;
  allProjects: boolean;
  totals: { receivedPaise: number; spentPaise: number; netPaise: number; debitCount: number; creditCount: number };
  byPerson: { name: string; count: number; spentPaise: number }[];
  byCategory: { name: string; count: number; spentPaise: number }[];
  credits: ReportEntry[];
  entries: ReportEntry[];
  fileBase: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Today's date (YYYY-MM-DD) in the given time zone. */
export function todayIn(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return parts; // en-CA formats as YYYY-MM-DD
}

export function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

const monthName = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "report";

export async function buildReportData(db: DB, q: ReportQuery, opts: { company: string; timeZone: string }): Promise<ReportData> {
  const project = q.projectId ? await getLiveProject(db, q.projectId) : null;
  const today = todayIn(opts.timeZone);

  let from: string, to: string, periodLabel: string, periodSlug: string;
  switch (q.period) {
    case "day":
      from = to = q.date!;
      periodLabel = longDate(from);
      periodSlug = from;
      break;
    case "month": {
      const [y, m] = q.month!.split("-").map(Number) as [number, number];
      from = `${q.month}-01`;
      to = `${q.month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
      periodLabel = monthName(q.month!);
      periodSlug = q.month!;
      break;
    }
    case "project":
      from = project!.startDate;
      to = project!.closedAt ? todayIn(opts.timeZone, project!.closedAt) : today;
      periodLabel = `Whole project (${longDate(from)} – ${longDate(to)})`;
      periodSlug = "whole-project";
      break;
    default:
      from = q.from!;
      to = q.to!;
      periodLabel = `${longDate(from)} – ${longDate(to)}`;
      periodSlug = `${from}_to_${to}`;
  }

  let personName: string | null = null;
  if (q.userId) {
    const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, q.userId)).limit(1);
    if (!u) throw badRequest("unknown_person", "That person doesn't exist");
    personName = u.name;
  }

  const filter = { projectId: q.projectId, userId: q.userId, from, to };
  const where = entryConditions(filter);
  const debitsWhere = entryConditions({ ...filter, type: "debit" });

  const fileCount = sql<number>`(select count(*)::int from ${attachments} where ${attachments.transactionId} = ${transactions.id})`;
  const [totalsRow, byPerson, byCategory, rows] = await Promise.all([
    db
      .select({
        received: sumReceived,
        spent: sumSpent,
        debits: sql<number>`count(*) filter (where ${transactions.type} = 'debit')::int`,
        credits: sql<number>`count(*) filter (where ${transactions.type} = 'credit')::int`,
      })
      .from(transactions)
      .innerJoin(projects, eq(projects.id, transactions.projectId))
      .where(where),
    db
      .select({ name: users.name, n: sql<number>`count(*)::int`, spent: sumSpent })
      .from(transactions)
      .innerJoin(projects, eq(projects.id, transactions.projectId))
      .innerJoin(users, eq(users.id, transactions.userId))
      .where(debitsWhere)
      .groupBy(users.id, users.name)
      .orderBy(sql`${sumSpent} desc`),
    db
      .select({ name: categories.name, n: sql<number>`count(*)::int`, spent: sumSpent })
      .from(transactions)
      .innerJoin(projects, eq(projects.id, transactions.projectId))
      .innerJoin(categories, eq(categories.id, transactions.categoryId))
      .where(debitsWhere)
      .groupBy(categories.id, categories.name)
      .orderBy(sql`${sumSpent} desc`),
    db
      .select({
        id: transactions.id,
        date: transactions.entryDate,
        project: projects.name,
        person: users.name,
        type: transactions.type,
        category: categories.name,
        receivedFrom: transactions.receivedFrom,
        description: transactions.description,
        amountPaise: transactions.amountPaise,
        files: fileCount,
      })
      .from(transactions)
      .innerJoin(projects, eq(projects.id, transactions.projectId))
      .innerJoin(users, eq(users.id, transactions.userId))
      .leftJoin(categories, eq(categories.id, transactions.categoryId))
      .where(where)
      .orderBy(asc(transactions.entryDate), asc(transactions.createdAt)),
  ]);

  const t = totalsRow[0];
  const received = Number(t?.received ?? 0);
  const spent = Number(t?.spent ?? 0);
  const entries: ReportEntry[] = rows.map((r) => ({
    id: r.id,
    date: r.date,
    project: r.project,
    person: r.person,
    type: r.type,
    category: r.category ?? "",
    receivedFrom: r.receivedFrom ?? "",
    description: r.description,
    amountPaise: Number(r.amountPaise),
    files: Number(r.files),
  }));

  const kindTitle = {
    individual: `Individual report · ${personName}`,
    team: "Team report",
    category: personName ? `Category-wise report · ${personName}` : "Category-wise report",
  }[q.kind];
  const projectLabel = project ? project.name : "All projects";

  return {
    company: opts.company,
    title: kindTitle,
    projectLabel,
    periodLabel,
    generatedLabel: new Date().toLocaleString("en-IN", { timeZone: opts.timeZone, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }),
    from,
    to,
    allProjects: !project,
    totals: {
      receivedPaise: received,
      spentPaise: spent,
      netPaise: received - spent,
      debitCount: Number(t?.debits ?? 0),
      creditCount: Number(t?.credits ?? 0),
    },
    byPerson: byPerson.map((r) => ({ name: r.name, count: Number(r.n), spentPaise: Number(r.spent) })),
    byCategory: byCategory.map((r) => ({ name: r.name, count: Number(r.n), spentPaise: Number(r.spent) })),
    credits: entries.filter((e) => e.type === "credit"),
    entries,
    fileBase: [slug(projectLabel), q.kind, personName ? slug(personName) : null, periodSlug].filter(Boolean).join("_"),
  };
}
