/**
 * Emergency password reset from the server, for when nobody can sign in to reset it in the app
 * (usually the only admin, with no email set up). Run on the server:
 *
 *   docker compose run --rm api node apps/api/dist/reset-password.js admin@company.com
 *   npm run db:reset-password -w @tem/api -- admin@company.com     # development
 *
 * Prints a one-time temporary password, which must be replaced at the next sign-in. It also signs
 * the account out everywhere, cancels pending reset links and lifts the wrong-password lock.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { createDb } from "./index.js";
import { loginThrottle, passwordResets, sessions, users } from "./schema.js";
import { hashPassword, loginThrottleKey, temporaryPassword } from "../lib/passwords.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error("Usage: reset-password.js <email>");
  process.exit(1);
}

const { db, pool } = createDb(url);
try {
  const [user] = await db.select().from(users).where(sql`lower(${users.email}) = ${email}`).limit(1);
  if (!user) {
    console.error(`No account uses ${email}.`);
    process.exitCode = 1;
  } else {
    const password = temporaryPassword();
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          passwordHash: await hashPassword(password),
          mustChangePassword: true,
          tokenVersion: sql`${users.tokenVersion} + 1`,
          updatedAt: now,
        })
        .where(eq(users.id, user.id));
      await tx.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)));
      await tx.update(passwordResets).set({ usedAt: now }).where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)));
      await tx.delete(loginThrottle).where(eq(loginThrottle.emailHash, loginThrottleKey(user.email)));
    });
    console.log(`Reset the password for ${user.name} (${user.email}, ${user.role}).`);
    console.log(`Temporary password: ${password}`);
    console.log("They are signed out everywhere and must choose a new password at the next sign-in.");
    if (!user.isActive) console.log("Note: this account is switched off. Switch it on in Team & access before they can sign in.");
  }
} finally {
  await pool.end();
}
