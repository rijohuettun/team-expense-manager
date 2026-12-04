import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { ADMIN, client, login, setup, type Ctx } from "./helpers.js";
import { purgeDeletedProjects } from "../src/lib/projects.js";

let ctx: Ctx;
let admin: ReturnType<typeof client>;
let member: ReturnType<typeof client>;
let memberId: string;
let other: ReturnType<typeof client>;
let categoryId: string;
let projectId: string;

beforeAll(async () => {
  ctx = await setup();
  admin = client(ctx.app, await login(ctx.app, ADMIN.email, ADMIN.password));
  const cats = await admin.get("/categories");
  categoryId = cats.body.items.find((c: { name: string }) => c.name === "Materials").id;
});
afterAll(async () => ctx.close());

describe("auth", () => {
  it("rejects a wrong password with a generic message", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/auth/login", payload: { email: ADMIN.email, password: "nope-nope" } });
    expect(res.statusCode).toBe(401);
    expect(res.json().message).toBe("Wrong email or password");
  });

  it("rejects requests without a session", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/projects" });
    expect(res.statusCode).toBe(401);
  });

  it("returns the signed-in user", async () => {
    const res = await admin.get("/auth/me");
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ email: ADMIN.email, role: "admin" });
  });
});

describe("team and seats", () => {
  it("creates members with a temporary password they must replace", async () => {
    const res = await admin.post("/users", { name: "Member 1", email: "M1@Test.local" });
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe("m1@test.local");
    memberId = res.body.user.id;
    const temp = res.body.tempPassword as string;

    const fresh = client(ctx.app, await login(ctx.app, "m1@test.local", temp));
    expect((await fresh.get("/projects")).body.error).toBe("password_change_required");
    const changed = await fresh.post("/auth/change-password", { currentPassword: temp, newPassword: "maple-harbor-23" });
    expect(changed.status).toBe(200);
    // Changing the password bumps the token version, so log in again with the new one.
    member = client(ctx.app, await login(ctx.app, "m1@test.local", "maple-harbor-23"));
    expect((await member.get("/projects")).status).toBe(200);
  });

  it("stops at the package seat limit", async () => {
    for (const i of [2, 3, 4]) {
      expect((await admin.post("/users", { name: `Member ${i}`, email: `m${i}@test.local` })).status).toBe(201);
    }
    const sixth = await admin.post("/users", { name: "Extra", email: "extra@test.local" });
    expect(sixth.status).toBe(409);
    expect(sixth.body.error).toBe("seat_limit");
  });

  it("hides emails from members and blocks member admin actions", async () => {
    const list = await member.get("/users");
    expect(list.body.items[0].email).toBeUndefined();
    expect((await member.post("/projects", { name: "X", startDate: "2026-01-01" })).status).toBe(403);
  });

  it("signs a member out everywhere when switched off", async () => {
    const res = await admin.post("/users", { name: "Temp", email: "temp@test.local" }).catch(() => null);
    expect(res?.status).toBe(409); // seats full; use member 4 instead
    const users = (await admin.get("/users")).body.items as { id: string; email: string }[];
    const m4 = users.find((u) => u.email === "m4@test.local")!;
    const reset = await admin.post(`/users/${m4.id}/reset-password`);
    const m4Session = client(ctx.app, await login(ctx.app, "m4@test.local", reset.body.tempPassword));
    await admin.patch(`/users/${m4.id}`, { isActive: false });
    expect((await m4Session.get("/auth/me")).status).toBe(401);
  });
});

describe("projects and entries", () => {
  it("lets the admin create a project", async () => {
    const res = await admin.post("/projects", { name: "Metro Office Block", clientName: "Acme Builders", startDate: "2026-06-12" });
    expect(res.status).toBe(201);
    projectId = res.body.project.id;
  });

  it("records debits and credits and totals them per project", async () => {
    const d = await member.post("/transactions", {
      type: "debit", projectId, amountPaise: 182000, entryDate: "2026-11-29", description: "Pickup hire", categoryId,
    });
    expect(d.status).toBe(201);
    expect(d.body.transaction.canEdit).toBe(true);

    const c = await member.post("/transactions", {
      type: "credit", projectId, amountPaise: 15000000, entryDate: "2026-11-28", description: "3rd instalment",
    });
    expect(c.status).toBe(201);
    expect(c.body.transaction.receivedFrom).toBe("Acme Builders");

    const p = await admin.get(`/projects/${projectId}`);
    expect(p.body.project).toMatchObject({ receivedPaise: 15000000, spentPaise: 182000, netPaise: 14818000, entryCount: 2 });
  });

  it("validates debit and credit fields", async () => {
    const noCategory = await member.post("/transactions", { type: "debit", projectId, amountPaise: 100, entryDate: "2026-11-01" });
    expect(noCategory.status).toBe(400);
    const zero = await member.post("/transactions", { type: "credit", projectId, amountPaise: 0, entryDate: "2026-11-01" });
    expect(zero.status).toBe(400);
  });

  it("lets only the recorder or the admin change an entry", async () => {
    const list = await admin.get(`/transactions?projectId=${projectId}`);
    const entry = list.body.items.find((t: { type: string }) => t.type === "debit");
    const users = (await admin.get("/users")).body.items as { id: string; email: string }[];
    const m2 = users.find((u) => u.email === "m2@test.local")!;
    const reset = await admin.post(`/users/${m2.id}/reset-password`);
    const m2Login = client(ctx.app, await login(ctx.app, "m2@test.local", reset.body.tempPassword));
    await m2Login.post("/auth/change-password", { currentPassword: reset.body.tempPassword, newPassword: "cobalt-meadow-64" });
    other = client(ctx.app, await login(ctx.app, "m2@test.local", "cobalt-meadow-64"));

    expect((await other.patch(`/transactions/${entry.id}`, { amountPaise: 1 })).status).toBe(403);
    expect((await admin.patch(`/transactions/${entry.id}`, { description: "Pickup hire, materials to site" })).status).toBe(200);
    expect((await member.patch(`/transactions/${entry.id}`, { categoryId })).status).toBe(200);
  });

  it("filters the list and returns totals and spend per person", async () => {
    const res = await admin.get(`/transactions?projectId=${projectId}&type=debit&from=2026-11-01&to=2026-11-30`);
    expect(res.body.total).toBe(1);
    expect(res.body.totals).toMatchObject({ receivedPaise: 0, spentPaise: 182000 });
    expect(res.body.spentByUser[0]).toMatchObject({ userId: memberId, spentPaise: 182000 });
  });

  it("builds the dashboard for a month", async () => {
    const res = await member.get(`/dashboard?projectId=${projectId}&from=2026-11-01&to=2026-11-30`);
    expect(res.status).toBe(200);
    expect(res.body.totals).toMatchObject({ receivedPaise: 15000000, spentPaise: 182000, debitCount: 1, creditCount: 1 });
    expect(res.body.byCategory[0]).toMatchObject({ name: "Materials", spentPaise: 182000 });
    expect(res.body.byMonth).toHaveLength(6);
    expect(res.body.byMonth.at(-1)).toMatchObject({ month: "2026-11", receivedPaise: 15000000, spentPaise: 182000 });
  });
});

describe("closing, deleting and restoring projects", () => {
  it("refuses to delete an active project", async () => {
    const res = await admin.del(`/projects/${projectId}`, { confirmName: "Metro Office Block" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("close_first");
  });

  it("blocks new entries once closed but keeps it in reports", async () => {
    expect((await admin.post(`/projects/${projectId}/close`)).status).toBe(200);
    const add = await member.post("/transactions", { type: "credit", projectId, amountPaise: 100, entryDate: "2026-12-01" });
    expect(add.status).toBe(409);
    expect(add.body.error).toBe("project_closed");
    const list = await member.get(`/transactions?projectId=${projectId}`);
    expect(list.body.total).toBe(2);
    expect(list.body.items[0].canEdit).toBe(false);
  });

  it("needs the exact name to delete, then moves it to the recycle bin", async () => {
    expect((await admin.del(`/projects/${projectId}`, { confirmName: "metro" })).body.error).toBe("name_mismatch");
    expect((await admin.del(`/projects/${projectId}`, { confirmName: "Metro Office Block" })).status).toBe(200);
    expect((await admin.get("/projects")).body.items).toHaveLength(0);
    expect((await admin.get(`/transactions?projectId=${projectId}`)).body.total).toBe(0);
    const bin = await admin.get("/projects/deleted");
    expect(bin.body.items[0]).toMatchObject({ id: projectId, entryCount: 2 });
  });

  it("restores within the recycle bin period", async () => {
    expect((await admin.post(`/projects/${projectId}/restore`)).status).toBe(200);
    expect((await admin.get("/projects")).body.items).toHaveLength(1);
  });

  it("purges projects deleted more than 30 days ago, with their entries", async () => {
    await admin.del(`/projects/${projectId}`, { confirmName: "Metro Office Block" });
    expect(await purgeDeletedProjects(ctx.db)).toEqual([]);
    await ctx.db.execute(sql`update projects set deleted_at = now() - interval '31 days'`);
    expect(await purgeDeletedProjects(ctx.db)).toEqual([projectId]);
    const left = await ctx.db.execute(sql`select count(*)::int as n from transactions`);
    expect(left.rows[0]).toMatchObject({ n: 0 });
  });
});

describe("categories", () => {
  it("hides categories from new entries without deleting them", async () => {
    const created = await admin.post("/categories", { name: "Scaffolding hire" });
    expect(created.status).toBe(201);
    expect((await admin.post("/categories", { name: "scaffolding HIRE" })).status).toBe(409);
    await admin.patch(`/categories/${created.body.category.id}`, { isHidden: true });
    const forMember = await member.get("/categories");
    expect(forMember.body.items.some((c: { name: string }) => c.name === "Scaffolding hire")).toBe(false);
    const forAdmin = await admin.get("/categories");
    expect(forAdmin.body.items.find((c: { name: string }) => c.name === "Scaffolding hire")).toMatchObject({ isHidden: true, usageCount: 0 });
  });
});
