import type { FastifyInstance } from "fastify";
import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, gt, isNull, sql } from "drizzle-orm";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  type AuthOptionsDTO,
  type SessionUser,
} from "@tem/shared";
import { passwordResets, users } from "../db/schema.js";
import { resetEmail } from "../lib/mailer.js";
import { HttpError, badRequest } from "../lib/errors.js";
import { DUMMY_HASH, hashPassword, verifyPassword } from "../lib/passwords.js";
import { SESSION_COOKIE } from "../app.js";

const RESET_TTL_MS = 30 * 60 * 1000;
const RESET_REQUESTS_PER_HOUR = 3;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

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

  app.get("/options", async (): Promise<AuthOptionsDTO> => ({ passwordResetByEmail: app.mailer !== null }));

  /**
   * Always answers the same way, whether or not the email has an account, so the form can't be used
   * to find out who works here. Sends at most 3 links per account per hour.
   */
  app.post(
    "/forgot-password",
    { config: { rateLimit: { max: 5, timeWindow: "15 minutes" } } },
    async (req) => {
      const { email } = forgotPasswordSchema.parse(req.body);
      const mailer = app.mailer;
      const done = { ok: true, message: "If that email has an account, a reset link is on its way." };
      if (!mailer) return done;
      const [user] = await db.select().from(users).where(sql`lower(${users.email}) = ${email}`).limit(1);
      if (!user || !user.isActive) return done;
      const [{ recent } = { recent: 0 }] = await db
        .select({ recent: count() })
        .from(passwordResets)
        .where(and(eq(passwordResets.userId, user.id), gt(passwordResets.createdAt, new Date(Date.now() - 60 * 60 * 1000))));
      if (recent >= RESET_REQUESTS_PER_HOUR) return done;

      const token = randomBytes(32).toString("base64url");
      await db.insert(passwordResets).values({
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + RESET_TTL_MS),
        requestedIp: req.ip,
      });
      const link = `${app.env.APP_URL!.replace(/\/$/, "")}/reset-password?token=${token}`;
      // Not awaited: the reply takes the same time whether or not the email has an account.
      mailer
        .send({ to: user.email, ...resetEmail({ name: user.name, link, company: app.env.COMPANY_NAME }) })
        .catch((err: unknown) => req.log.error(err, "Password reset email failed"));
      return done;
    },
  );

  app.post(
    "/reset-password",
    { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } },
    async (req, reply) => {
      const { token, newPassword } = resetPasswordSchema.parse(req.body);
      const [reset] = await db
        .select()
        .from(passwordResets)
        .where(and(eq(passwordResets.tokenHash, hashToken(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date())))
        .limit(1);
      const [user] = reset ? await db.select().from(users).where(eq(users.id, reset.userId)).limit(1) : [];
      if (!reset || !user || !user.isActive) {
        throw badRequest("invalid_reset_link", "This reset link has expired or was already used. Ask for a new one");
      }
      const [updated] = await db
        .update(users)
        .set({
          passwordHash: await hashPassword(newPassword),
          mustChangePassword: false,
          tokenVersion: sql`${users.tokenVersion} + 1`,
          lastLoginAt: new Date(),
        })
        .where(eq(users.id, user.id))
        .returning();
      // Every outstanding link for this person stops working, not just this one.
      await db.update(passwordResets).set({ usedAt: new Date() }).where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)));
      await app.issueSession(reply, updated!);
      return { user: toSession(updated!) };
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
