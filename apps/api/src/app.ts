import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import type { Role } from "@tem/shared";
import type { DB } from "./db/index.js";
import { users } from "./db/schema.js";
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
}

declare module "fastify" {
  interface FastifyInstance {
    db: DB;
    env: Env;
    storage: Storage;
    mailer: Mailer | null;
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireAdmin: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    issueSession: (reply: FastifyReply, user: { id: string; tokenVersion: number }) => Promise<void>;
  }
  interface FastifyRequest {
    authUser: AuthUser;
  }
  interface FastifyContextConfig {
    /** Routes a user may call while they still have to replace a temporary password. */
    allowDuringPasswordChange?: boolean;
  }
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: { sub: string; tv: number };
    user: { sub: string; tv: number };
  }
}

export async function buildApp(opts: { db: DB; env: Env; storage?: Storage; mailer?: Mailer | null }): Promise<FastifyInstance> {
  const { db, env } = opts;
  const app = Fastify({
    logger: env.NODE_ENV === "test" ? false : { level: env.LOG_LEVEL },
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 1_000_000,
  });

  app.decorate("db", db);
  app.decorate("env", env);
  app.decorate("storage", opts.storage ?? createStorage(env));
  app.decorate("mailer", opts.mailer === undefined ? createMailer(env) : opts.mailer);
  app.decorateRequest("authUser", null as unknown as AuthUser);

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cookie);
  await app.register(jwt, {
    secret: env.JWT_SECRET,
    cookie: { cookieName: SESSION_COOKIE, signed: false },
    sign: { expiresIn: `${env.SESSION_DAYS}d` },
  });
  await app.register(rateLimit, { global: false });

  app.decorate("issueSession", async (reply: FastifyReply, user: { id: string; tokenVersion: number }) => {
    const token = await reply.jwtSign({ sub: user.id, tv: user.tokenVersion });
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: "lax",
      path: "/",
      maxAge: env.SESSION_DAYS * 24 * 60 * 60,
    });
  });

  app.decorate("authenticate", async (req: FastifyRequest) => {
    let payload: { sub: string; tv: number };
    try {
      payload = await req.jwtVerify<{ sub: string; tv: number }>();
    } catch {
      throw new HttpError(401, "unauthenticated", "Please sign in");
    }
    const [user] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
        mustChangePassword: users.mustChangePassword,
        tokenVersion: users.tokenVersion,
      })
      .from(users)
      .where(eq(users.id, payload.sub))
      .limit(1);
    if (!user || !user.isActive || user.tokenVersion !== payload.tv) {
      throw new HttpError(401, "session_expired", "Your session has ended. Please sign in again");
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

  app.get("/health", async () => {
    await db.execute("select 1");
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
