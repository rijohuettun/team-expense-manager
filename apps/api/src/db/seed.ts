/**
 * First-run setup: creates the admin (from ADMIN_EMAIL / ADMIN_PASSWORD) and the default categories.
 * Safe to run again: it never touches an existing admin or category.
 *
 *   npm run db:seed              # admin + categories
 *   SEED_DEMO=true npm run db:seed   # also demo members, projects and entries (for reviews, not production)
 */
import { eq, sql } from "drizzle-orm";
import { DEFAULT_CATEGORIES } from "@tem/shared";
import { createDb, runMigrations } from "./index.js";
import { categories, projects, transactions, users } from "./schema.js";
import { hashPassword } from "../lib/passwords.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const { db, pool } = createDb(url);
await runMigrations(db);

const [admin] = await db.select().from(users).where(eq(users.role, "admin")).limit(1);
let adminId = admin?.id;
if (!admin) {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password || password.length < 12 || /change[-_ ]?me/i.test(password)) {
    throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters, not the example value) to create the admin");
  }
  const [created] = await db
    .insert(users)
    .values({
      name: process.env.ADMIN_NAME || "Admin",
      email,
      role: "admin",
      passwordHash: await hashPassword(password),
      // The seeded password sits in an env file, so ask for a new one at first sign-in.
      mustChangePassword: true,
    })
    .returning();
  adminId = created!.id;
  console.log(`Created admin ${email}. They will be asked to set a new password at first sign-in.`);
} else {
  console.log(`Admin already exists (${admin.email}); left unchanged.`);
}

for (const name of DEFAULT_CATEGORIES) {
  await db.insert(categories).values({ name }).onConflictDoNothing();
}
console.log(`Categories ready: ${DEFAULT_CATEGORIES.join(", ")}`);

if (process.env.SEED_DEMO === "true") {
  // Demo members share a published password: never on a real install.
  if (process.env.NODE_ENV === "production") throw new Error("SEED_DEMO is for development and reviews, not production");
  await seedDemo(adminId!);
}

await pool.end();

async function seedDemo(adminUserId: string) {
  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(projects);
  if (n > 0) {
    console.log("Demo data skipped: projects already exist.");
    return;
  }
  const memberHash = await hashPassword("demo-member-1");
  const members = await db
    .insert(users)
    .values(
      [1, 2, 3, 4].map((i) => ({
        name: `Member ${i}`,
        email: `member${i}@example.com`,
        role: "member" as const,
        passwordHash: memberHash,
      })),
    )
    .onConflictDoNothing()
    .returning();
  const cats = await db.select().from(categories);
  const cat = (name: string) => cats.find((c) => c.name === name)!.id;
  const [metro, riverside] = await db
    .insert(projects)
    .values([
      { name: "Metro Office Block", siteAddress: "[Site address]", clientName: "[Client name]", startDate: "2026-06-12", createdBy: adminUserId },
      { name: "Riverside Villa", siteAddress: "[Site address]", clientName: "[Client name]", startDate: "2026-03-04", createdBy: adminUserId },
    ])
    .returning();
  const people = [adminUserId, ...members.map((m) => m.id)];
  const debit = (projectId: string, who: number, category: string, rupees: number, date: string, description: string) => ({
    projectId, userId: people[who]!, type: "debit" as const, categoryId: cat(category), amountPaise: rupees * 100, entryDate: date, description,
  });
  await db.insert(transactions).values([
    { projectId: metro!.id, userId: adminUserId, type: "credit", receivedFrom: "[Client name]", amountPaise: 150000 * 100, entryDate: "2026-11-28", description: "Client payment, 3rd instalment" },
    debit(riverside!.id, 1, "Materials", 640, "2026-11-30", "Binding wire, 8 kg"),
    debit(metro!.id, 2, "Fuel & transport", 1820, "2026-11-29", "Pickup hire, materials to site"),
    debit(riverside!.id, 3, "Labour & wages", 2300, "2026-11-29", "Daily wages, 2 helpers"),
    debit(riverside!.id, 0, "Tools & consumables", 450, "2026-11-28", "Measuring tape"),
    debit(metro!.id, 4, "Materials", 1150, "2026-11-27", "PVC pipes and fittings"),
    debit(riverside!.id, 1, "Equipment hire", 380, "2026-11-27", "Grinder hire, half day"),
    debit(metro!.id, 2, "Misc", 220, "2026-11-26", "Drinking water cans"),
  ]);
  console.log("Demo data added: 4 members (password demo-member-1), 2 projects, 8 entries.");
}
