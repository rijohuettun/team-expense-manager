import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ADMIN, client, login, setup, type Ctx } from "./helpers.js";
import type { MailMessage } from "../src/lib/mailer.js";
import { passwordResets } from "../src/db/schema.js";
import { purgeDeletedProjects } from "../src/lib/projects.js";
import { assertNotFuture, todayIn } from "../src/lib/dates.js";

const sent: MailMessage[] = [];
const fakeMailer = { send: async (m: MailMessage) => void sent.push(m) };

let ctx: Ctx;
let admin: ReturnType<typeof client>;
let member: ReturnType<typeof client>;
let memberId: string;
let other: ReturnType<typeof client>;
let materials: string;
let labour: string;
let projectId: string;

// Smallest valid images: a 1x1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function newMember(name: string, email: string, password: string) {
  const res = await admin.post("/users", { name, email });
  const fresh = client(ctx.app, await login(ctx.app, email, res.body.tempPassword));
  await fresh.post("/auth/change-password", { currentPassword: res.body.tempPassword, newPassword: password });
  return { id: res.body.user.id as string, api: client(ctx.app, await login(ctx.app, email, password)) };
}

/** Signed links carry the browser-facing /api prefix; the app itself is mounted at the root. */
const local = (url: string) => url.replace(/^\/api/, "");

async function upload(api: ReturnType<typeof client>, entryId: string, body = PNG, contentType = "image/png", fileName = "receipt.png") {
  const target = await api.post(`/transactions/${entryId}/attachments/upload-url`, { contentType, sizeBytes: body.length, fileName });
  if (target.status !== 200) return { target, put: null, confirm: null };
  const put = await ctx.app.inject({ method: "PUT", url: local(target.body.url), headers: { ...target.body.headers, cookie: api.cookie }, payload: body });
  const confirm = await api.post(`/transactions/${entryId}/attachments`, { key: target.body.key, fileName });
  return { target, put, confirm };
}

beforeAll(async () => {
  ctx = await setup({ mailer: fakeMailer, env: { APP_URL: "https://expenses.example.in", COMPANY_NAME: "Acme Builders" } });
  admin = client(ctx.app, await login(ctx.app, ADMIN.email, ADMIN.password));
  const m = await newMember("Ravi Kumar", "ravi@test.local", "quartz-pebble-35");
  member = m.api;
  memberId = m.id;
  other = (await newMember("Anu Thomas", "anu@test.local", "copper-lantern-58")).api;
  const cats = (await admin.get("/categories")).body.items as { id: string; name: string }[];
  materials = cats.find((c) => c.name === "Materials")!.id;
  labour = cats.find((c) => c.name === "Labour & wages")!.id;
  projectId = (await admin.post("/projects", { name: "Metro Office Block", startDate: "2026-10-01", clientName: "Metro Ltd" })).body.project.id;
});
afterAll(async () => ctx.close());

// ---------------------------------------------------------------------------
describe("receipt photos and payment proof", () => {
  let entryId: string;

  beforeAll(async () => {
    const res = await member.post("/transactions", {
      type: "debit", projectId, categoryId: materials, amountPaise: 1250000, entryDate: "2026-11-04", description: "Cement 50 bags",
    });
    entryId = res.body.transaction.id;
  });

  it("uploads through a signed link, attaches the file and serves it back", async () => {
    const { target, put, confirm } = await upload(member, entryId);
    expect(target.status).toBe(200);
    expect(target.body.url).toMatch(/^\/api\/files\/upload\?/);
    expect(put!.statusCode).toBe(200);
    expect(confirm!.status).toBe(201);
    expect(confirm!.body.attachment).toMatchObject({ fileName: "receipt.png", mimeType: "image/png", sizeBytes: PNG.length });

    const view = await ctx.app.inject({ method: "GET", url: local(confirm!.body.attachment.url), headers: { cookie: member.cookie } });
    // Local file links also need a session: a link copied out of the app is no use on its own.
    expect((await ctx.app.inject({ method: "GET", url: local(confirm!.body.attachment.url) })).statusCode).toBe(401);
    expect(view.statusCode).toBe(200);
    expect(view.headers["content-type"]).toBe("image/png");
    expect(view.headers["x-content-type-options"]).toBe("nosniff");
    expect(view.rawPayload.equals(PNG)).toBe(true);

    const detail = await member.get(`/transactions/${entryId}`);
    expect(detail.body.transaction.attachmentCount).toBe(1);
    expect(detail.body.transaction.attachments).toHaveLength(1);
    const list = await member.get(`/transactions?projectId=${projectId}`);
    expect(list.body.items.find((t: { id: string }) => t.id === entryId).attachmentCount).toBe(1);
  });

  it("rejects tampered or mismatched upload links", async () => {
    const target = await member.post(`/transactions/${entryId}/attachments/upload-url`, { contentType: "image/png", sizeBytes: PNG.length });
    const tampered = local(target.body.url).replace(/sig=[^&]+/, "sig=AAAA");
    expect((await ctx.app.inject({ method: "PUT", url: tampered, headers: { "content-type": "image/png", cookie: member.cookie }, payload: PNG })).statusCode).toBe(403);
    const otherKey = local(target.body.url).replace(/key=[^&]+/, `key=${encodeURIComponent(`entries/${entryId}/evil.png`)}`);
    expect((await ctx.app.inject({ method: "PUT", url: otherKey, headers: { "content-type": "image/png", cookie: member.cookie }, payload: PNG })).statusCode).toBe(403);
    const wrongType = await ctx.app.inject({ method: "PUT", url: local(target.body.url), headers: { "content-type": "application/pdf", cookie: member.cookie }, payload: PNG });
    expect(wrongType.statusCode).toBe(400);
  });

  it("refuses file types and sizes outside the rules", async () => {
    const html = await member.post(`/transactions/${entryId}/attachments/upload-url`, { contentType: "text/html", sizeBytes: 10 });
    expect(html.status).toBe(400);
    const big = await member.post(`/transactions/${entryId}/attachments/upload-url`, { contentType: "image/jpeg", sizeBytes: 11 * 1024 * 1024 });
    expect(big.status).toBe(400);
  });

  it("only the person who recorded the entry, or the admin, can add or remove files", async () => {
    expect((await other.post(`/transactions/${entryId}/attachments/upload-url`, { contentType: "image/png", sizeBytes: 10 })).status).toBe(403);
    const { confirm } = await upload(admin, entryId, PNG, "image/png", "admin.png");
    expect(confirm!.status).toBe(201);
    const id = confirm!.body.attachment.id;
    expect((await other.del(`/transactions/${entryId}/attachments/${id}`)).status).toBe(403);
    expect((await member.del(`/transactions/${entryId}/attachments/${id}`)).status).toBe(200);
  });

  it("won't attach a file that wasn't uploaded or belongs to another entry", async () => {
    const notUploaded = await member.post(`/transactions/${entryId}/attachments`, { key: `entries/${entryId}/missing.png` });
    expect(notUploaded.status).toBe(400);
    expect(notUploaded.body.error).toBe("not_uploaded");
    const foreign = await member.post(`/transactions/${entryId}/attachments`, { key: "entries/00000000-0000-0000-0000-000000000000/x.png" });
    expect(foreign.body.error).toBe("wrong_key");
    const traversal = await member.post(`/transactions/${entryId}/attachments`, { key: `entries/${entryId}/../../../etc/passwd` });
    expect(traversal.status).toBeGreaterThanOrEqual(400);
  });

  it("allows up to five files per entry", async () => {
    for (let i = 0; i < 4; i++) expect((await upload(member, entryId)).confirm!.status).toBe(201);
    const sixth = await member.post(`/transactions/${entryId}/attachments/upload-url`, { contentType: "image/png", sizeBytes: 10 });
    expect(sixth.status).toBe(400);
    expect(sixth.body.error).toBe("too_many_files");
  });

  it("locks files once the project is closed", async () => {
    const p = (await admin.post("/projects", { name: "Lock Test", startDate: "2026-10-01" })).body.project.id;
    const e = (await member.post("/transactions", { type: "credit", projectId: p, amountPaise: 500000, entryDate: "2026-11-01", receivedFrom: "Client" })).body.transaction.id;
    expect((await upload(member, e, PNG, "image/png", "proof.png")).confirm!.status).toBe(201);
    await admin.post(`/projects/${p}/close`);
    const res = await member.post(`/transactions/${e}/attachments/upload-url`, { contentType: "image/png", sizeBytes: 10 });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("project_closed");
  });

  it("removes files from storage when deleted entries are purged after 30 days", async () => {
    const e = (await member.post("/transactions", { type: "debit", projectId, categoryId: labour, amountPaise: 1000, entryDate: "2026-11-05" })).body.transaction.id;
    const { target } = await upload(member, e);
    const file = path.join(ctx.storageDir, target.body.key);
    expect(existsSync(file)).toBe(true);
    await member.del(`/transactions/${e}`);
    await purgeDeletedProjects(ctx.db, ctx.app.storage, new Date(Date.now() + 31 * 24 * 3600 * 1000));
    expect(existsSync(file)).toBe(false);
    expect(existsSync(path.join(ctx.storageDir, `entries/${entryId}`))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe("Excel and PDF reports", () => {
  let reportProject: string;

  beforeAll(async () => {
    reportProject = (await admin.post("/projects", { name: "Riverside Villa", startDate: "2026-09-15" })).body.project.id;
    const add = (api: ReturnType<typeof client>, body: object) => api.post("/transactions", { projectId: reportProject, ...body });
    await add(admin, { type: "credit", amountPaise: 50000000, entryDate: "2026-10-02", receivedFrom: "Mr. Varghese", description: "Advance" });
    await add(member, { type: "debit", categoryId: materials, amountPaise: 1234550, entryDate: "2026-10-10", description: "Steel rods" });
    await add(member, { type: "debit", categoryId: labour, amountPaise: 800000, entryDate: "2026-11-03", description: "Masons, week 1" });
    await add(admin, { type: "debit", categoryId: labour, amountPaise: 1500000, entryDate: "2026-11-20", description: "Masons, week 3" });
    const gone = await add(admin, { type: "debit", categoryId: materials, amountPaise: 99999900, entryDate: "2026-11-21", description: "Deleted entry" });
    await admin.del(`/transactions/${gone.body.transaction.id}`);
  });

  const get = (api: ReturnType<typeof client>, query: Record<string, string>) =>
    api.get(`/reports?${new URLSearchParams(query).toString()}`);

  async function workbook(res: { res: { rawPayload: Buffer } }) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.res.rawPayload as unknown as ArrayBuffer);
    return wb;
  }

  it("builds a team report for the whole project as Excel", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: `/reports?format=xlsx&kind=team&period=project&projectId=${reportProject}`,
      headers: { cookie: (await login(ctx.app, ADMIN.email, ADMIN.password)) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("spreadsheetml");
    expect(res.headers["content-disposition"]).toBe('attachment; filename="riverside-villa_team_whole-project.xlsx"');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.rawPayload as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Summary", "Client payments", "Entries"]);

    const summary = wb.getWorksheet("Summary")!;
    const values = summary.getSheetValues().flat().filter((v) => v !== undefined && v !== null);
    expect(values).toContain("Acme Builders");
    expect(values).toContain("Team report");
    expect(values).toContain(500000); // received ₹5,00,000
    expect(values).toContain(35345.5); // spent ₹35,345.50 (deleted entry left out)
    expect(values).toContain(464654.5); // net
    expect(values).toContain("Ravi Kumar");

    const entries = wb.getWorksheet("Entries")!;
    expect(entries.rowCount).toBe(1 + 4 + 1); // header, four live entries, total
    expect(entries.getRow(1).getCell(1).value).toBe("Date");
    const total = entries.getRow(6);
    expect(total.getCell(1).value).toBe("Total");
    expect((total.getCell(6).value as { formula: string }).formula).toBe("SUM(F2:F5)");
    expect(entries.getRow(2).getCell(9).value).toMatchObject({ hyperlink: expect.stringMatching(/^https:\/\/expenses\.example\.in\/transactions\//) });
  });

  it("limits an individual report to one person and a month", async () => {
    const res = await get(member, { format: "xlsx", kind: "individual", period: "month", month: "2026-11", projectId: reportProject, userId: memberId });
    expect(res.status).toBe(200);
    expect(res.res.headers["content-disposition"]).toContain("riverside-villa_individual_ravi-kumar_2026-11.xlsx");
    const wb = await workbook(res);
    const entries = wb.getWorksheet("Entries")!;
    expect(entries.rowCount).toBe(3); // header, "Masons, week 1", total
    expect(entries.getRow(2).getCell(5).value).toBe("Masons, week 1");
    expect(entries.getRow(2).getCell(6).value).toBe(8000);
  });

  it("covers every project in a category-wise report and skips the recycle bin", async () => {
    const binned = (await admin.post("/projects", { name: "Binned Site", startDate: "2026-10-01" })).body.project.id;
    await admin.post("/transactions", { type: "debit", projectId: binned, categoryId: materials, amountPaise: 777700, entryDate: "2026-11-02" });
    await admin.post(`/projects/${binned}/close`);
    await admin.del(`/projects/${binned}`, { confirmName: "Binned Site" });

    const res = await get(admin, { format: "xlsx", kind: "category", period: "range", from: "2026-11-01", to: "2026-11-30" });
    expect(res.status).toBe(200);
    expect(res.res.headers["content-disposition"]).toContain("all-projects_category_2026-11-01_to_2026-11-30.xlsx");
    const wb = await workbook(res);
    const entries = wb.getWorksheet("Entries")!;
    expect(entries.getRow(1).getCell(2).value).toBe("Project");
    const projects = new Set<string>();
    entries.eachRow((row, n) => { if (n > 1 && row.getCell(1).value !== "Total") projects.add(String(row.getCell(2).value)); });
    expect(projects.has("Binned Site")).toBe(false);
    expect(projects.has("Riverside Villa")).toBe(true);
  });

  it("builds a PDF with rupee amounts", async () => {
    const res = await get(member, { format: "pdf", kind: "team", period: "project", projectId: reportProject });
    expect(res.status).toBe(200);
    expect(res.res.headers["content-type"]).toBe("application/pdf");
    expect(res.res.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    const dir = mkdtempSync(path.join(tmpdir(), "tem-pdf-"));
    const file = path.join(dir, "r.pdf");
    writeFileSync(file, res.res.rawPayload);
    let text = "";
    try {
      text = execFileSync("pdftotext", ["-layout", file, "-"]).toString();
    } catch {
      return; // pdftotext isn't installed here; the header check above still ran
    }
    expect(text).toContain("Acme Builders");
    expect(text).toContain("Team report · Riverside Villa");
    expect(text).toContain("₹ 5,00,000");
    expect(text).toContain("₹ 35,345.50");
    expect(text).toContain("Ravi Kumar");
    expect(text).not.toContain("Deleted entry");
  });

  it("checks the report options", async () => {
    expect((await get(admin, { format: "xlsx", kind: "individual", period: "project", projectId: reportProject })).status).toBe(400);
    expect((await get(admin, { format: "xlsx", kind: "team", period: "month", month: "2026-13" })).status).toBe(400);
    expect((await get(admin, { format: "xlsx", kind: "team", period: "range", from: "2026-11-30", to: "2026-11-01" })).status).toBe(400);
    expect((await get(admin, { format: "xlsx", kind: "team", period: "project" })).status).toBe(400);
    expect((await get(admin, { format: "csv", kind: "team", period: "day", date: "2026-11-03" })).status).toBe(400);
    const anon = await ctx.app.inject({ method: "GET", url: "/reports?format=pdf&kind=team&period=day&date=2026-11-03" });
    expect(anon.statusCode).toBe(401);
  });
});

// ---------------------------------------------------------------------------
describe("forgot password by email", () => {
  const tokenFrom = (m: MailMessage) => new URL(m.text.match(/https:\/\/\S+/)![0]).searchParams.get("token")!;

  it("tells the login page that email resets are available", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/auth/options" });
    expect(res.json()).toEqual({ passwordResetByEmail: true });
  });

  it("answers the same way for unknown emails and sends nothing", async () => {
    sent.length = 0;
    const res = await ctx.app.inject({ method: "POST", url: "/auth/forgot-password", payload: { email: "nobody@test.local" } });
    expect(res.statusCode).toBe(200);
    expect(res.json().message).toBe("If that email has an account, a reset link is on its way.");
    expect(sent).toHaveLength(0);
  });

  it("emails a one-time link that sets a new password and signs out old sessions", async () => {
    sent.length = 0;
    const oldSession = await login(ctx.app, "anu@test.local", "copper-lantern-58");
    const res = await ctx.app.inject({ method: "POST", url: "/auth/forgot-password", payload: { email: "ANU@test.local" } });
    expect(res.statusCode).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("anu@test.local");
    expect(sent[0]!.subject).toBe("Reset your Acme Builders password");
    expect(sent[0]!.text).toContain("https://expenses.example.in/reset-password?token=");
    const token = tokenFrom(sent[0]!);

    const reset = await ctx.app.inject({ method: "POST", url: "/auth/reset-password", payload: { token, newPassword: "willow-kettle-42" } });
    expect(reset.statusCode).toBe(200);
    expect(reset.cookies.find((c) => c.name === "tem_session")).toBeTruthy();
    expect((await client(ctx.app, oldSession).get("/projects")).status).toBe(401);
    await expect(login(ctx.app, "anu@test.local", "copper-lantern-58")).rejects.toThrow();
    await login(ctx.app, "anu@test.local", "willow-kettle-42");

    const again = await ctx.app.inject({ method: "POST", url: "/auth/reset-password", payload: { token, newPassword: "onyx-glacier-17" } });
    expect(again.statusCode).toBe(400);
    expect(again.json().error).toBe("invalid_reset_link");
  });

  it("refuses expired links", async () => {
    sent.length = 0;
    await ctx.app.inject({ method: "POST", url: "/auth/forgot-password", payload: { email: "ravi@test.local" } });
    const token = tokenFrom(sent[0]!);
    await ctx.db.update(passwordResets).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(passwordResets.userId, memberId));
    const res = await ctx.app.inject({ method: "POST", url: "/auth/reset-password", payload: { token, newPassword: "saffron-ridge-90" } });
    expect(res.statusCode).toBe(400);
  });

  it("sends at most three links per person per hour", async () => {
    sent.length = 0;
    for (let i = 0; i < 3; i++) {
      // A different address each time, so the per-address rate limit doesn't hide the per-person cap.
      await ctx.app.inject({ method: "POST", url: "/auth/forgot-password", payload: { email: "ravi@test.local" }, remoteAddress: `10.0.0.${i + 1}` });
    }
    // One request was already made for Ravi in the previous test, so only two more go out.
    expect(sent).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
describe("found in QA on the Docker build", () => {
  it("refuses impossible dates with a 400, not a server error", async () => {
    const project = await admin.post("/projects", { name: "QA Bad Date", startDate: "2026-02-30" });
    expect(project.status).toBe(400);
    const entry = await admin.post("/transactions", { type: "debit", projectId, categoryId: materials, amountPaise: 100, entryDate: "2026-04-31" });
    expect(entry.status).toBe(400);
    const report = await admin.get(`/reports?format=xlsx&kind=team&period=day&date=2026-02-29`);
    expect(report.status).toBe(400); // 2026 is not a leap year
  });

  it("names what is duplicated", async () => {
    const dup = await admin.post("/projects", { name: "metro office block", startDate: "2026-10-01" });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toBe("A project with that name already exists");
    const cat = await admin.post("/categories", { name: "materials" });
    expect(cat.body.message).toBe("A category with that name already exists");
  });
});

// ---------------------------------------------------------------------------
describe("entry dates can't be in the future (India time)", () => {
  const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

  it("refuses a future-dated expense and a post-dated cheque, and says which field", async () => {
    const tomorrow = addDays(todayIn(), 1);
    const debit = await member.post("/transactions", { type: "debit", projectId, categoryId: materials, amountPaise: 500000, entryDate: tomorrow });
    expect(debit.status).toBe(400);
    expect(debit.body).toMatchObject({ error: "future_date", issues: [{ path: "entryDate", message: "The date can't be later than today" }] });
    const cheque = await member.post("/transactions", { type: "credit", projectId, amountPaise: 500000, entryDate: "2099-01-10" });
    expect(cheque.status).toBe(400);
  });

  it("accepts today and won't let an existing entry move into the future", async () => {
    const today = await member.post("/transactions", { type: "debit", projectId, categoryId: materials, amountPaise: 1000, entryDate: todayIn() });
    expect(today.status).toBe(201);
    const id = today.body.transaction.id;
    expect((await member.patch(`/transactions/${id}`, { entryDate: addDays(todayIn(), 30) })).status).toBe(400);
    expect((await member.patch(`/transactions/${id}`, { description: "date untouched" })).status).toBe(200);
  });

  it("uses India time, not the server's clock", () => {
    // 20:00 UTC on 3 Dec is already 01:30 on 4 Dec in Kerala.
    const lateUtc = new Date("2026-12-03T20:00:00Z");
    expect(todayIn(undefined, lateUtc)).toBe("2026-12-04");
    expect(() => assertNotFuture("2026-12-04", lateUtc)).not.toThrow();
    expect(() => assertNotFuture("2026-12-05", lateUtc)).toThrow("later than today");
  });
});

