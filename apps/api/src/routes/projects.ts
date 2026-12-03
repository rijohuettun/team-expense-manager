import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import {
  RECYCLE_BIN_DAYS,
  projectCreateSchema,
  projectDeleteSchema,
  projectListQuerySchema,
  projectUpdateSchema,
  type DeletedProjectDTO,
} from "@tem/shared";
import { z } from "zod";
import { projects } from "../db/schema.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { getLiveProject, projectTotalsSubquery, toProjectDTO } from "../lib/projects.js";

const idParam = z.object({ id: z.uuid() });
const DAY = 24 * 60 * 60 * 1000;

export async function projectRoutes(app: FastifyInstance) {
  const { db } = app;

  app.get("/", { preHandler: app.authenticate }, async (req) => {
    const { status } = projectListQuerySchema.parse(req.query);
    const totals = projectTotalsSubquery(db);
    const rows = await db
      .select({ project: projects, totals: { receivedPaise: totals.receivedPaise, spentPaise: totals.spentPaise, entryCount: totals.entryCount } })
      .from(projects)
      .leftJoin(totals, eq(totals.projectId, projects.id))
      .where(and(isNull(projects.deletedAt), status === "all" ? undefined : eq(projects.status, status)))
      .orderBy(asc(projects.status), desc(projects.startDate), asc(projects.name));
    return { items: rows.map((r) => toProjectDTO(r.project, r.totals)) };
  });

  /** Recycle bin (admin). */
  app.get("/deleted", { preHandler: app.requireAdmin }, async () => {
    const totals = projectTotalsSubquery(db);
    const rows = await db
      .select({ project: projects, totals: { receivedPaise: totals.receivedPaise, spentPaise: totals.spentPaise, entryCount: totals.entryCount } })
      .from(projects)
      .leftJoin(totals, eq(totals.projectId, projects.id))
      .where(isNotNull(projects.deletedAt))
      .orderBy(desc(projects.deletedAt));
    const items: DeletedProjectDTO[] = rows.map(({ project, totals: t }) => ({
      id: project.id,
      name: project.name,
      deletedAt: project.deletedAt!.toISOString(),
      purgeAt: new Date(project.deletedAt!.getTime() + RECYCLE_BIN_DAYS * DAY).toISOString(),
      entryCount: Number(t?.entryCount ?? 0),
    }));
    return { items };
  });

  app.get("/:id", { preHandler: app.authenticate }, async (req) => {
    const { id } = idParam.parse(req.params);
    const totals = projectTotalsSubquery(db);
    const [row] = await db
      .select({ project: projects, totals: { receivedPaise: totals.receivedPaise, spentPaise: totals.spentPaise, entryCount: totals.entryCount } })
      .from(projects)
      .leftJoin(totals, eq(totals.projectId, projects.id))
      .where(and(eq(projects.id, id), isNull(projects.deletedAt)))
      .limit(1);
    if (!row) throw notFound("Project");
    return { project: toProjectDTO(row.project, row.totals) };
  });

  app.post("/", { preHandler: app.requireAdmin }, async (req, reply) => {
    const input = projectCreateSchema.parse(req.body);
    const [p] = await db
      .insert(projects)
      .values({ ...input, createdBy: req.authUser.id })
      .returning();
    reply.status(201);
    return { project: toProjectDTO(p!, null) };
  });

  app.patch("/:id", { preHandler: app.requireAdmin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = projectUpdateSchema.parse(req.body);
    await getLiveProject(db, id);
    const [p] = await db.update(projects).set(input).where(eq(projects.id, id)).returning();
    return { project: toProjectDTO(p!, null) };
  });

  /** Closed projects take no new entries but stay in dashboards and reports. */
  app.post("/:id/close", { preHandler: app.requireAdmin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const p = await getLiveProject(db, id);
    if (p.status === "closed") throw conflict("already_closed", `${p.name} is already closed`);
    const [u] = await db
      .update(projects)
      .set({ status: "closed", closedAt: new Date() })
      .where(eq(projects.id, id))
      .returning();
    return { project: toProjectDTO(u!, null) };
  });

  app.post("/:id/reopen", { preHandler: app.requireAdmin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const p = await getLiveProject(db, id);
    if (p.status === "active") throw conflict("already_active", `${p.name} is already active`);
    const [u] = await db
      .update(projects)
      .set({ status: "active", closedAt: null })
      .where(eq(projects.id, id))
      .returning();
    return { project: toProjectDTO(u!, null) };
  });

  /** Moves a closed project to the recycle bin. The admin must type its exact name. */
  app.delete("/:id", { preHandler: app.requireAdmin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { confirmName } = projectDeleteSchema.parse(req.body ?? {});
    const p = await getLiveProject(db, id);
    if (p.status !== "closed") {
      throw conflict("close_first", "Close the project before deleting it");
    }
    if (confirmName.trim() !== p.name) {
      throw badRequest("name_mismatch", "Type the project name exactly to confirm");
    }
    await db.update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, id));
    return { ok: true, purgeAt: new Date(Date.now() + RECYCLE_BIN_DAYS * DAY).toISOString() };
  });

  app.post("/:id/restore", { preHandler: app.requireAdmin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const [p] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), isNotNull(projects.deletedAt)))
      .limit(1);
    if (!p) throw notFound("Deleted project");
    const [u] = await db.update(projects).set({ deletedAt: null }).where(eq(projects.id, id)).returning();
    return { project: toProjectDTO(u!, null) };
  });
}
