import type { FastifyInstance } from "fastify";
import { asc, count, eq, sql } from "drizzle-orm";
import { userCreateSchema, userUpdateSchema, type UserDTO } from "@tem/shared";
import { z } from "zod";
import { users } from "../db/schema.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { hashPassword, temporaryPassword } from "../lib/passwords.js";

const idParam = z.object({ id: z.uuid() });

export async function userRoutes(app: FastifyInstance) {
  const { db, env } = app;

  /** Everyone gets names (for filters); only the admin gets emails and status details. */
  app.get("/", async (req) => {
    const rows = await db.select().from(users).orderBy(sql`${users.role} = 'member'`, asc(users.name));
    const isAdmin = req.authUser.role === "admin";
    const items: UserDTO[] = rows.map((u) => ({
      id: u.id,
      name: u.name,
      role: u.role,
      isActive: u.isActive,
      ...(isAdmin ? { email: u.email, lastLoginAt: u.lastLoginAt?.toISOString() ?? null } : {}),
    }));
    return { items, seatLimit: env.SEAT_LIMIT, seatsUsed: rows.length };
  });

  /** Creates a member with a temporary password, within the package's seat limit. */
  app.post("/", { preHandler: app.requireAdmin }, async (req, reply) => {
    const input = userCreateSchema.parse(req.body);
    const [{ value: used } = { value: 0 }] = await db.select({ value: count() }).from(users);
    if (used >= env.SEAT_LIMIT) {
      throw conflict("seat_limit", `All ${env.SEAT_LIMIT} accounts in your package are in use`);
    }
    const tempPassword = temporaryPassword();
    const [user] = await db
      .insert(users)
      .values({
        name: input.name,
        email: input.email,
        role: "member",
        passwordHash: await hashPassword(tempPassword),
        mustChangePassword: true,
      })
      .returning();
    reply.status(201);
    return { user: { id: user!.id, name: user!.name, email: user!.email, role: user!.role, isActive: true }, tempPassword };
  });

  app.patch("/:id", { preHandler: app.requireAdmin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const input = userUpdateSchema.parse(req.body);
    const [target] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!target) throw notFound("User");
    if (input.isActive === false && target.role === "admin") {
      throw badRequest("cannot_disable_admin", "The admin account can't be switched off");
    }
    const [updated] = await db
      .update(users)
      .set({
        ...input,
        // Switching someone off signs them out everywhere.
        ...(input.isActive === false ? { tokenVersion: sql`${users.tokenVersion} + 1` } : {}),
      })
      .where(eq(users.id, id))
      .returning();
    if (input.isActive === false) await app.revokeSessions(id);
    return {
      user: { id: updated!.id, name: updated!.name, email: updated!.email, role: updated!.role, isActive: updated!.isActive },
    };
  });

  /** Lost phone or a password that may have leaked: end every sign-in this person has. */
  app.post("/:id/sign-out", { preHandler: app.requireAdmin }, async (req) => {
    const { id } = idParam.parse(req.params);
    if (id === req.authUser.id) {
      throw badRequest("use_account_page", "Use Sign out other devices on your Account page for your own account");
    }
    const [updated] = await db
      .update(users)
      .set({ tokenVersion: sql`${users.tokenVersion} + 1` })
      .where(eq(users.id, id))
      .returning({ id: users.id });
    if (!updated) throw notFound("User");
    await app.revokeSessions(id);
    return { ok: true };
  });

  app.post("/:id/reset-password", { preHandler: app.requireAdmin }, async (req) => {
    const { id } = idParam.parse(req.params);
    if (id === req.authUser.id) {
      throw badRequest("use_change_password", "Use Change password for your own account");
    }
    const tempPassword = temporaryPassword();
    const [updated] = await db
      .update(users)
      .set({
        passwordHash: await hashPassword(tempPassword),
        mustChangePassword: true,
        tokenVersion: sql`${users.tokenVersion} + 1`,
      })
      .where(eq(users.id, id))
      .returning({ id: users.id });
    if (!updated) throw notFound("User");
    await app.revokeSessions(id);
    return { tempPassword };
  });
}
