import type { FastifyInstance } from "fastify";
import { eq, sql } from "drizzle-orm";
import { changePasswordSchema, loginSchema, type SessionUser } from "@tem/shared";
import { users } from "../db/schema.js";
import { HttpError, badRequest } from "../lib/errors.js";
import { DUMMY_HASH, hashPassword, verifyPassword } from "../lib/passwords.js";
import { SESSION_COOKIE } from "../app.js";

const toSession = (u: { id: string; name: string; email: string; role: "admin" | "member"; mustChangePassword: boolean }): SessionUser => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  mustChangePassword: u.mustChangePassword,
});

export async function authRoutes(app: FastifyInstance) {
  const { db } = app;

  app.post(
    "/login",
    { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } },
    async (req, reply) => {
      const { email, password } = loginSchema.parse(req.body);
      const [user] = await db
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`)
        .limit(1);
      const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
      if (!user || !ok || !user.isActive) {
        throw new HttpError(401, "invalid_credentials", "Wrong email or password");
      }
      await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
      await app.issueSession(reply, user);
      return { user: toSession(user) };
    },
  );

  app.post("/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get(
    "/me",
    { preHandler: app.authenticate, config: { allowDuringPasswordChange: true } },
    async (req) => ({ user: toSession(req.authUser) }),
  );

  app.post(
    "/change-password",
    {
      preHandler: app.authenticate,
      config: { allowDuringPasswordChange: true, rateLimit: { max: 10, timeWindow: "15 minutes" } },
    },
    async (req, reply) => {
      const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
      const [user] = await db.select().from(users).where(eq(users.id, req.authUser.id)).limit(1);
      if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
        throw badRequest("wrong_password", "Your current password is not correct");
      }
      const [updated] = await db
        .update(users)
        .set({
          passwordHash: await hashPassword(newPassword),
          mustChangePassword: false,
          tokenVersion: sql`${users.tokenVersion} + 1`,
        })
        .where(eq(users.id, user.id))
        .returning();
      // Signs out other devices (old token version) and keeps this one signed in.
      await app.issueSession(reply, updated!);
      return { user: toSession(updated!) };
    },
  );
}
