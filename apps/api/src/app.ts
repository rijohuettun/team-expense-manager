import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { ZodError } from "zod";
import type { Role } from "@tem/shared";
import type { DB } from "./db/index.js";
import { sessions, users } from "./db/schema.js";
import type { Env } from "./env.js";
import { HttpError, forbidden } from "./lib/errors.js";
import { authRoutes } from "./routes/auth.js";
import { userRoutes } from "./routes/users.js";
import { categoryRoutes } from "./routes/categories.js";
import { projectRoutes } from "./routes/projects.js";
import { transactionRoutes } from "./routes/transactions.js";
import { dashboardRoutes } from "./routes/dashboard.js";
import { fileRoutes } from "./routes/files.js";
import { reportRoutes } from "./routes/reports.js";
import { createStorage, type Storage } from "./lib/storage.js";
import { createMailer, type Mailer } from "./lib/mailer.js";
import { pwnedPasswordsChecker, type BreachChecker } from "./lib/passwords.js";

export const SESSION_COOKIE = "tem_session";

/** Unique indexes in schema.ts, in words people understand. */
const DUPLICATE_MESSAGES: Record<string, string> = {
  projects_name_live_idx: "A project with that name already exists",
  users_email_lower_idx: "Someone already uses that email",
  categories_name_lower_idx: "A category with that name already exists",
};

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  mustChangePassword: boolean;
  tokenVersion: number;
  /** The signed-in device (row in sessions). */
  sessionId: string;
}

/** How often a session's "last seen" time is written, at most. */
const LAST_SEEN_EVERY_MS = 5 * 60 * 1000;
const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

declare module "fastify" {
  interface FastifyInstance {
    db: DB;
    env: Env;
    storage: Storage;
    mailer: Mailer | null;
    breachChecker: BreachChecker | null;
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireAdmin: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /** Starts a session for this device and sets the cookie. */
    issueSession: (req: FastifyRequest, reply: FastifyReply, user: { id: string; tokenVersion: number }) => Promise<void>;
    /** Signs a person out on every device, or every device but one. */
    revokeSessions: (userId: string, exceptSessionId?: string) => Promise<void>;
    /** Every route with whether it needs a session; the security tests walk this list. */
    routeList: { method: string; url: string; public: boolean }[];
  }
  interface FastifyRequest {
    authUser: AuthUser;
  }
  interface FastifyContextConfig {
    /** Routes a user may call while they still have to replace a temporary password. */
    allowDuringPasswordChange?: boolean;
    /** Reachable without signing in. Every other route needs a session (deny by default). */
    public?: boolean;
  }
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: { sub: string; tv: number; sid: string };
    user: { sub: string; tv: number; sid: string };
  }
}

export async function buildApp(opts: {
  db: DB;
  env: Env;
  storage?: Storage;
  mailer?: Mailer | null;
  breachChecker?: BreachChecker | null;
}): Promise<FastifyInstance> {
  const { db, env } = opts;
  const app = Fastify({
    logger:
      env.NODE_ENV === "test"
        ? false
        : {
            level: env.LOG_LEVEL,
            // Never write session cookies, passwords or signed file links to the logs.
            redact: { paths: ["req.headers.cookie", "req.headers.authorization", "res.headers['set-cookie']"], censor: "[hidden]" },
            serializers: {
              req: (req: { method: string; url: string; ip: string }) => ({
                method: req.method,
                url: req.url.replace(/([?&](sig|token)=)[^&]+/g, "$1[hidden]"),
                ip: req.ip,
              }),
            },
          },
    // A hop count is supported by Fastify (proxy-addr) but missing from its types.
    trustProxy: (env.TRUST_PROXY_HOPS > 0 ? env.TRUST_PROXY_HOPS : false) as unknown as boolean,
    bodyLimit: 1_000_000,
  });

  app.decorate("db", db);
  app.decorate("env", env);
  app.decorate("storage", opts.storage ?? createStorage(env));
  app.decorate("mailer", opts.mailer === undefined ? createMailer(env) : opts.mailer);
  app.decorate(
    "breachChecker",
    opts.breachChecker === undefined ? (env.PASSWORD_BREACH_CHECK ? pwnedPasswordsChecker : null) : opts.breachChecker,
  );
  app.decorateRequest("authUser", null as unknown as AuthUser);

  // The API only answers JSON and receipt files: nothing it sends should run scripts or be framed.
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
    },
    crossOriginResourcePolicy: { policy: "same-origin" },
  });
  await app.register(cookie);
  await app.register(jwt, {
    secret: env.JWT_SECRET,
    cookie: { cookieName: SESSION_COOKIE, signed: false },
    sign: { expiresIn: `${env.SESSION_DAYS}d` },
  });
  // Every route: 300 requests a minute per client IP. Sign-in, password and report routes set tighter limits.
  await app.register(rateLimit, { global: true, max: 300, timeWindow: "1 minute" });

  /**
   * Cross-site request forgery: the session cookie is SameSite=Lax, and on top of that a browser
   * request that changes data must come from this app's own pages. Browsers send Sec-Fetch-Site and
   * Origin; scripts and curl don't, and they don't carry anyone's cookie.
   */
  const appOrigin = env.APP_URL ? new URL(env.APP_URL).origin : null;
  app.addHook("onRequest", async (req) => {
    if (!UNSAFE_METHODS.has(req.method)) return;
    const site = req.headers["sec-fetch-site"];
    const origin = req.headers.origin;
    if ((site && site !== "same-origin") || (origin && appOrigin && origin !== appOrigin)) {
      throw new HttpError(403, "cross_site", "This request must come from the app itself");
    }
  });

  app.decorate("issueSession", async (req: FastifyRequest, reply: FastifyReply, user: { id: string; tokenVersion: number }) => {
    const [session] = await db
      .insert(sessions)
      .values({
        userId: user.id,
        expiresAt: new Date(Date.now() + env.SESSION_DAYS * 86_400_000),
        userAgent: (req.headers["user-agent"] ?? "").slice(0, 300),
        ip: req.ip,
      })
      .returning({ id: sessions.id });
    const token = await reply.jwtSign({ sub: user.id, tv: user.tokenVersion, sid: session!.id });
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: "lax",
      path: "/",
      maxAge: env.SESSION_DAYS * 24 * 60 * 60,
    });
  });

  app.decorate("revokeSessions", async (userId: string, exceptSessionId?: string) => {
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(eq(sessions.userId, userId), isNull(sessions.revokedAt), exceptSessionId ? ne(sessions.id, exceptSessionId) : undefined),
      );
  });

  app.decorate("authenticate", async (req: FastifyRequest) => {
    if (req.authUser) return; // already checked for this request
    let payload: { sub: string; tv: number; sid?: string };
    try {
      payload = await req.jwtVerify<{ sub: string; tv: number; sid?: string }>();
    } catch {
      throw new HttpError(401, "unauthenticated", "Please sign in");
    }
    const ended = new HttpError(401, "session_expired", "Your session has ended. Please sign in again");
    if (!payload.sid) throw ended; // cookies from before sessions were tracked
    const [row] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
        mustChangePassword: users.mustChangePassword,
        tokenVersion: users.tokenVersion,
        sessionUserId: sessions.userId,
        revokedAt: sessions.revokedAt,
        expiresAt: sessions.expiresAt,
        lastSeenAt: sessions.lastSeenAt,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(sessions.id, payload.sid))
      .limit(1);
    const now = Date.now();
    if (!row || row.sessionUserId !== payload.sub || row.revokedAt || row.expiresAt.getTime() <= now) throw ended;
    if (now - row.lastSeenAt.getTime() > env.SESSION_IDLE_DAYS * 86_400_000) {
      await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, payload.sid));
      throw ended;
    }
    const user = row;
    if (!user.isActive || user.tokenVersion !== payload.tv) throw ended;
    if (now - row.lastSeenAt.getTime() > LAST_SEEN_EVERY_MS) {
      await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, payload.sid));
    }
    if (user.mustChangePassword && !req.routeOptions.config.allowDuringPasswordChange) {
      throw new HttpError(403, "password_change_required", "Set a new password to continue");
    }
    req.authUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
      tokenVersion: user.tokenVersion,
      sessionId: payload.sid,
    };
  });

  app.decorate("requireAdmin", async (req: FastifyRequest, reply: FastifyReply) => {
    await app.authenticate(req, reply);
    if (req.authUser.role !== "admin") throw forbidden("Only the admin can do that");
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: "validation",
        message: err.issues[0]?.message ?? "Invalid input",
        issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }
    if (err instanceof HttpError) {
      return reply.status(err.statusCode).send({
        error: err.code,
        message: err.message,
        ...(err.field ? { issues: [{ path: err.field, message: err.message }] } : {}),
      });
    }
    const pgCode = (err as { code?: string; cause?: { code?: string } }).cause?.code ?? (err as { code?: string }).code;
    if (pgCode === "23505") {
      const constraint = (err as { cause?: { constraint?: string } }).cause?.constraint ?? (err as { constraint?: string }).constraint ?? "";
      return reply.status(409).send({ error: "duplicate", message: DUPLICATE_MESSAGES[constraint] ?? "That name or email is already in use" });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) {
      return reply.status(429).send({ error: "rate_limited", message: "Too many attempts. Try again in a few minutes" });
    }
    if (status && status >= 400 && status < 500) {
      return reply.status(status).send({ error: "bad_request", message: (err as Error).message });
    }
    req.log.error(err);
    return reply.status(500).send({ error: "server_error", message: "Something went wrong" });
  });

  // Deny by default: a route needs a session unless it is marked public.
  const routeList: { method: string; url: string; public: boolean }[] = [];
  app.decorate("routeList", routeList);
  app.addHook("onRoute", (r) => {
    for (const method of [r.method].flat()) {
      if (method !== "HEAD") routeList.push({ method, url: r.url, public: r.config?.public === true });
    }
  });
  app.addHook("preHandler", async (req, reply) => {
    if (!req.routeOptions.url || req.routeOptions.config.public) return;
    await app.authenticate(req, reply);
  });

  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: "not_found", message: "Not found" }));

  app.get("/health", { config: { public: true } }, async () => {
    await db.execute(sql`select 1`);
    return { ok: true };
  });

  await app.register(authRoutes, { prefix: "/auth" });
  await app.register(userRoutes, { prefix: "/users" });
  await app.register(categoryRoutes, { prefix: "/categories" });
  await app.register(projectRoutes, { prefix: "/projects" });
  await app.register(transactionRoutes, { prefix: "/transactions" });
  await app.register(dashboardRoutes, { prefix: "/dashboard" });
  await app.register(reportRoutes, { prefix: "/reports" });
  await app.register(fileRoutes, { prefix: "/files" });

  return app;
}
