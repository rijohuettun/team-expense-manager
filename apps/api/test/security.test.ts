import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSigner } from "fast-jwt";
import { eq } from "drizzle-orm";
import { ADMIN, client, login, setup, type Ctx } from "./helpers.js";
import { loginThrottle, sessions, users } from "../src/db/schema.js";
import { loadEnv } from "../src/env.js";
import { temporaryPassword } from "../src/lib/passwords.js";
import type { MailMessage } from "../src/lib/mailer.js";

const sent: MailMessage[] = [];
/** Pretends these two passwords are in public breach lists. */
const breached = new Map([["correct horse battery staple", 1_270], ["sunny-monsoon-kochi-2026", 3]]);

let ctx: Ctx;
let admin: ReturnType<typeof client>;
let memberId: string;
const MEMBER = { email: "lakshmi@test.local", password: "tidal-orchid-83-ember" };
let ipCounter = 10;
/** Each sign-in from its own address, so the per-IP limit doesn't get in the way of per-email checks. */
const freshIp = () => `10.1.0.${ipCounter++}`;

const signIn = (email: string, password: string, ip = freshIp()) =>
  ctx.app.inject({ method: "POST", url: "/auth/login", payload: { email, password }, remoteAddress: ip });

beforeAll(async () => {
  ctx = await setup({
    mailer: { send: async (m) => void sent.push(m) },
    breachChecker: async (pw) => breached.get(pw) ?? 0,
    env: { APP_URL: "https://expenses.example.in", COMPANY_NAME: "Acme Builders" },
  });
  admin = client(ctx.app, await login(ctx.app, ADMIN.email, ADMIN.password));
  const created = await admin.post("/users", { name: "Lakshmi Nair", email: MEMBER.email });
  memberId = created.body.user.id;
  const temp = client(ctx.app, await login(ctx.app, MEMBER.email, created.body.tempPassword));
  expect((await temp.post("/auth/change-password", { currentPassword: created.body.tempPassword, newPassword: MEMBER.password })).status).toBe(200);
});
afterAll(async () => ctx.close());

describe("every route needs a session unless it is meant to be public", () => {
  it("keeps the public list short", () => {
    const pub = ctx.app.routeList.filter((r) => r.public).map((r) => `${r.method} ${r.url}`).sort();
    expect(pub).toEqual([
      "GET /auth/options",
      "GET /health",
      "POST /auth/forgot-password",
      "POST /auth/login",
      "POST /auth/logout",
      "POST /auth/reset-password",
    ]);
  });

  it("answers 401 on every other route without a session", async () => {
    const id = "00000000-0000-4000-8000-000000000000";
    const guarded = ctx.app.routeList.filter((r) => !r.public);
    expect(guarded.length).toBeGreaterThan(25);
    for (const r of guarded) {
      const url = r.url.replace(/:[a-zA-Z]+/g, id);
      const res = await ctx.app.inject({ method: r.method as "GET", url, payload: r.method === "GET" ? undefined : {} });
      expect(res.statusCode, `${r.method} ${r.url}`).toBe(401);
    }
  });

  it("refuses cookies from before device sessions, and forged ones", async () => {
    const [user] = await ctx.db.select().from(users).where(eq(users.id, memberId));
    const sign = createSigner({ key: "test-secret-test-secret-test-secret-123", expiresIn: 60_000 });
    const old = sign({ sub: memberId, tv: user!.tokenVersion }); // no session id
    expect((await client(ctx.app, `tem_session=${old}`).get("/projects")).status).toBe(401);
    const forged = createSigner({ key: "someone-elses-secret-value-0123456789" })({ sub: memberId, tv: 0, sid: "x" });
    expect((await client(ctx.app, `tem_session=${forged}`).get("/projects")).status).toBe(401);
  });

  it("returns a plain 404 that doesn't describe the server", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/.env" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "not_found", message: "Not found" });
  });
});

describe("signed-in devices", () => {
  it("signing out ends the session on the server, not just in the browser", async () => {
    const cookie = await login(ctx.app, MEMBER.email, MEMBER.password, freshIp());
    const api = client(ctx.app, cookie);
    expect((await api.get("/projects")).status).toBe(200);
    await api.post("/auth/logout");
    // Someone who copied the cookie before sign-out can't use it.
    expect((await api.get("/projects")).status).toBe(401);
  });

  it("lists devices, signs out one, then all others", async () => {
    const phone = client(ctx.app, await login(ctx.app, MEMBER.email, MEMBER.password, freshIp()));
    const laptop = client(ctx.app, await login(ctx.app, MEMBER.email, MEMBER.password, freshIp()));
    const list = (await laptop.get("/auth/sessions")).body.items as { id: string; current: boolean }[];
    expect(list.filter((s) => s.current)).toHaveLength(1);
    expect(list.length).toBeGreaterThanOrEqual(2);

    const phoneId = ((await phone.get("/auth/sessions")).body.items as { id: string; current: boolean }[]).find((s) => s.current)!.id;
    expect((await admin.del(`/auth/sessions/${phoneId}`)).status).toBe(404); // not the admin's to end
    expect((await laptop.del(`/auth/sessions/${phoneId}`)).status).toBe(200);
    expect((await phone.get("/projects")).status).toBe(401);

    const tablet = client(ctx.app, await login(ctx.app, MEMBER.email, MEMBER.password, freshIp()));
    expect((await laptop.post("/auth/sessions/sign-out-others")).status).toBe(200);
    expect((await tablet.get("/projects")).status).toBe(401);
    expect((await laptop.get("/projects")).status).toBe(200);
  });

  it("ends a sign-in that hasn't been used for a week", async () => {
    const api = client(ctx.app, await login(ctx.app, MEMBER.email, MEMBER.password, freshIp()));
    const id = ((await api.get("/auth/sessions")).body.items as { id: string; current: boolean }[]).find((s) => s.current)!.id;
    await ctx.db.update(sessions).set({ lastSeenAt: new Date(Date.now() - 8 * 86_400_000) }).where(eq(sessions.id, id));
    expect((await api.get("/projects")).status).toBe(401);
  });

  it("lets the admin sign a member out everywhere", async () => {
    const api = client(ctx.app, await login(ctx.app, MEMBER.email, MEMBER.password, freshIp()));
    expect((await admin.post(`/users/${memberId}/sign-out`)).status).toBe(200);
    expect((await api.get("/projects")).status).toBe(401);
    expect((await api.post(`/users/${memberId}/sign-out`)).status).toBe(401);
  });
});

describe("guessing passwords", () => {
  it("locks an email for 15 minutes after five wrong passwords, from any IP", async () => {
    sent.length = 0;
    for (let i = 0; i < 5; i++) expect((await signIn(MEMBER.email, `wrong-guess-${i}`)).statusCode).toBe(401);
    const locked = await signIn(MEMBER.email, MEMBER.password);
    expect(locked.statusCode).toBe(429);
    expect(locked.json().message).toMatch(/Too many wrong passwords for this email/);
    // The owner hears about it.
    expect(sent.at(-1)).toMatchObject({ to: MEMBER.email, subject: "Sign-in to Acme Builders paused after wrong passwords" });

    // When the lock runs out, the right password works and clears the count.
    await ctx.db.update(loginThrottle).set({ lockedUntil: new Date(Date.now() - 1000) });
    expect((await signIn(MEMBER.email, MEMBER.password)).statusCode).toBe(200);
    expect(await ctx.db.select().from(loginThrottle)).toHaveLength(0);
  });

  it("answers the same for emails that don't exist, so the lock doesn't reveal who has an account", async () => {
    for (let i = 0; i < 5; i++) await signIn("nobody@test.local", `guess-${i}`);
    const res = await signIn("nobody@test.local", "guess-5");
    expect(res.statusCode).toBe(429);
    expect(res.json().message).toMatch(/Too many wrong passwords for this email/);
  });

  it("limits each IP, and a made-up X-Forwarded-For doesn't get around it", async () => {
    // The web app passes on the address Caddy saw as the last X-Forwarded-For entry; anything
    // earlier in the header is whatever the client claimed.
    let last = 0;
    for (let i = 0; i < 12; i++) {
      const res = await ctx.app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: `probe${i}@test.local`, password: "whatever-at-all" },
        headers: { "x-forwarded-for": `203.0.113.${i}, 198.51.100.7` },
        remoteAddress: "172.18.0.3",
      });
      last = res.statusCode;
    }
    expect(last).toBe(429);
  });
});

describe("new passwords", () => {
  let api: ReturnType<typeof client>;
  beforeAll(async () => {
    api = client(ctx.app, await login(ctx.app, MEMBER.email, MEMBER.password, freshIp()));
  });
  const change = (newPassword: string) => api.post("/auth/change-password", { currentPassword: MEMBER.password, newPassword });

  it.each([
    ["short", "short-pw-1", /At least 12 characters/],
    ["over bcrypt's 72 bytes", "ഇ".repeat(25), /At most 72 characters/],
    ["the person's name", "lakshmi-nair-2026", /name, email or the company name/],
    ["the company name", "acmebuilders#2026", /name, email or the company name/],
    ["a dressed-up common word", "Password@2026!!", /too easy to guess/],
    ["a repeated chunk", "abc123abc123abc123", /too easy to guess/],
    ["a known breached password", "correct horse battery staple", /appeared in 1,270 data breaches/],
  ])("refuses %s", async (_label, newPassword, message) => {
    const res = await change(newPassword);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(message);
    expect(res.body.issues?.[0]?.path).toBe("newPassword");
  });

  it("accepts a passphrase and signs out the person's other devices", async () => {
    const other = client(ctx.app, await login(ctx.app, MEMBER.email, MEMBER.password, freshIp()));
    const res = await change("lantern-quill-fjord-48");
    expect(res.status).toBe(200);
    expect((await other.get("/projects")).status).toBe(401);
    MEMBER.password = "lantern-quill-fjord-48";
  });

  it("checks passwords set from a reset link too", async () => {
    sent.length = 0;
    await ctx.app.inject({ method: "POST", url: "/auth/forgot-password", payload: { email: MEMBER.email }, remoteAddress: freshIp() });
    const token = new URL(sent[0]!.text.match(/https:\/\/\S+/)![0]).searchParams.get("token")!;
    const weak = await ctx.app.inject({ method: "POST", url: "/auth/reset-password", payload: { token, newPassword: "sunny-monsoon-kochi-2026" } });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().message).toMatch(/appeared in 3 data breaches/);
  });

  it("gives out temporary passwords that are hard to guess", () => {
    const samples = new Set(Array.from({ length: 50 }, temporaryPassword));
    expect(samples.size).toBe(50);
    for (const p of samples) expect(p).toMatch(/^[a-z]+-[a-z]+-\d{4}-[a-z]+$/);
  });
});

describe("requests from other sites", () => {
  it("refuses changes that a browser sends from another site", async () => {
    const cookie = admin.cookie;
    const crossSite = await ctx.app.inject({
      method: "POST",
      url: "/projects",
      payload: { name: "Planted", startDate: "2026-11-01" },
      headers: { cookie, "sec-fetch-site": "cross-site", origin: "https://evil.example" },
    });
    expect(crossSite.statusCode).toBe(403);
    expect(crossSite.json().error).toBe("cross_site");
    const wrongOrigin = await ctx.app.inject({
      method: "DELETE",
      url: "/projects/00000000-0000-4000-8000-000000000000",
      headers: { cookie, origin: "https://expenses.example.in.evil.example" },
    });
    expect(wrongOrigin.statusCode).toBe(403);
    const sameOrigin = await ctx.app.inject({
      method: "POST",
      url: "/projects",
      payload: { name: "From the app", startDate: "2026-11-01" },
      headers: { cookie, "sec-fetch-site": "same-origin", origin: "https://expenses.example.in" },
    });
    expect(sameOrigin.statusCode).toBe(201);
  });

  it("sends security headers on API answers", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/health" });
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBeDefined();
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("production settings", () => {
  const base = { NODE_ENV: "production", DATABASE_URL: "postgres://app:Rk7pQ2vX9mWs4Lb8@db:5432/expenses" };
  const strongSecret = "9f2c4e7a1b8d3f6e0a5c2b9d7e4f1a3c6b8d0e2f4a7c9b1d3e5f7a9c0b2d4e6f";

  it("refuses example and patterned secrets", () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: "dev-only-secret-at-least-32-characters-long" })).toThrow(/JWT_SECRET/);
    expect(() => loadEnv({ ...base, JWT_SECRET: "a".repeat(64) })).toThrow(/JWT_SECRET/);
    expect(() => loadEnv({ ...base, JWT_SECRET: strongSecret })).not.toThrow();
  });

  it("refuses a weak database password, insecure cookies on https, and debug logging", () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: strongSecret, DATABASE_URL: "postgres://app:changeme@db/x" })).toThrow(/database password/);
    expect(() => loadEnv({ ...base, JWT_SECRET: strongSecret, COOKIE_SECURE: "false", APP_URL: "https://expenses.example.in" })).toThrow(/COOKIE_SECURE/);
    expect(() => loadEnv({ ...base, JWT_SECRET: strongSecret, LOG_LEVEL: "debug" })).toThrow(/LOG_LEVEL/);
    // Plain-http testing on this computer stays possible.
    expect(() => loadEnv({ ...base, JWT_SECRET: strongSecret, COOKIE_SECURE: "false", APP_URL: "http://localhost:8090" })).not.toThrow();
  });
});
