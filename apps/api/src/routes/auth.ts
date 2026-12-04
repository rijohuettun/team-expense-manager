import type { FastifyInstance } from "fastify";
import { createHash, randomBytes } from "node:crypto";
import { and, count, desc, eq, gt, isNull, sql } from "drizzle-orm";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  type AuthOptionsDTO,
  type DeviceSessionDTO,
  type SessionUser,
} from "@tem/shared";
import { loginThrottle, passwordResets, sessions, users } from "../db/schema.js";
import { lockoutEmail, resetEmail } from "../lib/mailer.js";
import { HttpError, badRequest } from "../lib/errors.js";
import { DUMMY_HASH, assertAcceptablePassword, hashPassword, loginThrottleKey, verifyPassword } from "../lib/passwords.js";
import { SESSION_COOKIE } from "../app.js";

const RESET_TTL_MS = 30 * 60 * 1000;
const RESET_REQUESTS_PER_HOUR = 3;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Five wrong passwords for one email in 15 minutes lock that email for 15 minutes. */
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;

/** "Chrome on Android" from a user-agent string, for the signed-in devices list. */
function describeDevice(ua: string): string {
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad|iPod/.test(ua) ? "iPhone or iPad" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "unknown device";
  return `${browser} on ${os}`;
}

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
    { config: { public: true, rateLimit: { max: 10, timeWindow: "15 minutes" } } },
    async (req, reply) => {
      const { email, password } = loginSchema.parse(req.body);
      const key = loginThrottleKey(email);
      const now = new Date();
      const [throttle] = await db.select().from(loginThrottle).where(eq(loginThrottle.emailHash, key)).limit(1);
      if (throttle?.lockedUntil && throttle.lockedUntil > now) {
        const minutes = Math.ceil((throttle.lockedUntil.getTime() - now.getTime()) / 60_000);
        // Same answer whether or not the email has an account.
        throw new HttpError(429, "locked", `Too many wrong passwords for this email. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or ask your admin to reset your password`);
      }

      const [user] = await db
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`)
        .limit(1);
      const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
      if (!user || !ok || !user.isActive) {
        const freshWindow = !throttle || now.getTime() - throttle.windowStartedAt.getTime() > FAILURE_WINDOW_MS;
        const failures = freshWindow ? 1 : throttle.failures + 1;
        const lockedUntil = failures >= MAX_FAILURES ? new Date(now.getTime() + LOCK_MS) : null;
        await db
          .insert(loginThrottle)
          .values({ emailHash: key, failures, windowStartedAt: freshWindow ? now : throttle.windowStartedAt, lockedUntil })
          .onConflictDoUpdate({
            target: loginThrottle.emailHash,
            set: { failures, windowStartedAt: freshWindow ? now : throttle!.windowStartedAt, lockedUntil },
          });
        if (lockedUntil && user?.isActive && app.mailer) {
          // Tell the owner: if it wasn't them, someone may have their email and is guessing.
          app.mailer
            .send({ to: user.email, ...lockoutEmail({ name: user.name, company: app.env.COMPANY_NAME, appUrl: app.env.APP_URL }) })
            .catch((err: unknown) => req.log.error(err, "Lockout email failed"));
        }
        if (lockedUntil) req.log.warn({ emailHash: key.slice(0, 12) }, "Sign-in locked after repeated failures");
        throw new HttpError(401, "invalid_credentials", "Wrong email or password");
      }
      if (throttle) await db.delete(loginThrottle).where(eq(loginThrottle.emailHash, key));
      await db.update(users).set({ lastLoginAt: now }).where(eq(users.id, user.id));
      await app.issueSession(req, reply, user);
      return { user: toSession(user) };
    },
  );

  app.get("/options", { config: { public: true } }, async (): Promise<AuthOptionsDTO> => ({ passwordResetByEmail: app.mailer !== null }));

  /**
   * Always answers the same way, whether or not the email has an account, so the form can't be used
   * to find out who works here. Sends at most 3 links per account per hour.
   */
  app.post(
    "/forgot-password",
    { config: { public: true, rateLimit: { max: 5, timeWindow: "15 minutes" } } },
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
    { config: { public: true, rateLimit: { max: 10, timeWindow: "15 minutes" } } },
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
      await assertAcceptablePassword(newPassword, { email: user.email, name: user.name, company: app.env.COMPANY_NAME }, app.breachChecker);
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
      // A reset means the old password may be known: sign out every device and lift any lockout.
      await app.revokeSessions(user.id);
      await db.delete(loginThrottle).where(eq(loginThrottle.emailHash, loginThrottleKey(user.email)));
      await app.issueSession(req, reply, updated!);
      return { user: toSession(updated!) };
    },
  );

  /** Ends this device's session on the server too, so a copied cookie stops working. */
  app.post("/logout", { config: { public: true } }, async (req, reply) => {
    try {
      const { sid, sub } = await req.jwtVerify<{ sub: string; sid?: string }>();
      if (sid) await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.id, sid), eq(sessions.userId, sub)));
    } catch {
      // No valid cookie: nothing to end.
    }
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/me", { config: { allowDuringPasswordChange: true } }, async (req) => ({ user: toSession(req.authUser) }));

  /** The devices this person is signed in on. */
  app.get("/sessions", { config: { allowDuringPasswordChange: true } }, async (req): Promise<{ items: DeviceSessionDTO[] }> => {
    const rows = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, req.authUser.id), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
      .orderBy(desc(sessions.lastSeenAt));
    const idleCutoff = Date.now() - app.env.SESSION_IDLE_DAYS * 86_400_000;
    return {
      items: rows
        .filter((r) => r.lastSeenAt.getTime() > idleCutoff)
        .map((r) => ({
          id: r.id,
          device: describeDevice(r.userAgent),
          ip: r.ip,
          signedInAt: r.createdAt.toISOString(),
          lastSeenAt: r.lastSeenAt.toISOString(),
          current: r.id === req.authUser.sessionId,
        })),
    };
  });

  app.delete("/sessions/:id", { config: { allowDuringPasswordChange: true } }, async (req) => {
    const { id } = req.params as { id: string };
    const [ended] = await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, id), eq(sessions.userId, req.authUser.id), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    if (!ended) throw new HttpError(404, "not_found", "That device is already signed out");
    return { ok: true };
  });

  /** Lost phone, or a password you think someone saw: sign out everywhere except here. */
  app.post("/sessions/sign-out-others", { config: { allowDuringPasswordChange: true } }, async (req) => {
    await app.revokeSessions(req.authUser.id, req.authUser.sessionId);
    return { ok: true };
  });

  app.post(
    "/change-password",
    { config: { allowDuringPasswordChange: true, rateLimit: { max: 10, timeWindow: "15 minutes" } } },
    async (req, reply) => {
      const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
      const [user] = await db.select().from(users).where(eq(users.id, req.authUser.id)).limit(1);
      if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
        throw badRequest("wrong_password", "Your current password is not correct");
      }
      await assertAcceptablePassword(newPassword, { email: user.email, name: user.name, company: app.env.COMPANY_NAME }, app.breachChecker);
      const [updated] = await db
        .update(users)
        .set({
          passwordHash: await hashPassword(newPassword),
          mustChangePassword: false,
          tokenVersion: sql`${users.tokenVersion} + 1`,
        })
        .where(eq(users.id, user.id))
        .returning();
      // Signs out every other device and keeps this one signed in.
      await app.revokeSessions(user.id, req.authUser.sessionId);
      await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, req.authUser.sessionId));
      await app.issueSession(req, reply, updated!);
      return { user: toSession(updated!) };
    },
  );
}
