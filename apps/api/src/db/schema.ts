import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("role", ["admin", "member"]);
export const projectStatusEnum = pgEnum("project_status", ["active", "closed"]);
export const entryTypeEnum = pgEnum("entry_type", ["debit", "credit"]);

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: roleEnum("role").notNull().default("member"),
    isActive: boolean("is_active").notNull().default(true),
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    /** Bumped on password change, reset or deactivation so older session cookies stop working. */
    tokenVersion: integer("token_version").notNull().default(0),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("users_email_lower_idx").on(sql`lower(${t.email})`)],
);

export const categories = pgTable(
  "categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    isHidden: boolean("is_hidden").notNull().default(false),
    ...timestamps,
  },
  (t) => [uniqueIndex("categories_name_lower_idx").on(sql`lower(${t.name})`)],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    siteAddress: text("site_address").notNull().default(""),
    clientName: text("client_name").notNull().default(""),
    startDate: date("start_date", { mode: "string" }).notNull(),
    status: projectStatusEnum("status").notNull().default("active"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** Recycle bin: set when an admin deletes a closed project; purged after 30 days. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("projects_name_live_idx")
      .on(sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
    index("projects_status_live_idx").on(t.status).where(sql`${t.deletedAt} is null`),
  ],
);

export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    type: entryTypeEnum("type").notNull(),
    categoryId: uuid("category_id").references(() => categories.id, { onDelete: "restrict" }),
    receivedFrom: text("received_from"),
    /** Always positive; `type` gives the direction. Integer paise, never a float. */
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    description: text("description").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    check("transactions_amount_positive", sql`${t.amountPaise} > 0`),
    check(
      "transactions_type_fields",
      sql`(${t.type} = 'debit' and ${t.categoryId} is not null and ${t.receivedFrom} is null)
       or (${t.type} = 'credit' and ${t.categoryId} is null)`,
    ),
    index("transactions_project_date_idx").on(t.projectId, t.entryDate),
    index("transactions_project_user_date_idx").on(t.projectId, t.userId, t.entryDate),
    index("transactions_category_idx").on(t.categoryId),
  ],
);

/** Receipt photos on debits, payment proof (photo or PDF) on credits. Files live in object storage. */
export const attachments = pgTable(
  "attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    storageKey: text("storage_key").notNull(),
    fileName: text("file_name").notNull().default(""),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("attachments_transaction_idx").on(t.transactionId),
    uniqueIndex("attachments_storage_key_idx").on(t.storageKey),
  ],
);

/** Forgot-password links: only a SHA-256 hash of the token is stored. Single use, short-lived. */
export const passwordResets = pgTable(
  "password_resets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    requestedIp: text("requested_ip"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("password_resets_token_hash_idx").on(t.tokenHash),
    index("password_resets_user_created_idx").on(t.userId, t.createdAt),
  ],
);

export type User = typeof users.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type Attachment = typeof attachments.$inferSelect;

/**
 * One row per signed-in device. The session cookie carries the row id, so a single device can be
 * signed out, or every device at once, and a lost phone stops working the moment its row is revoked.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    userAgent: text("user_agent").notNull().default(""),
    ip: text("ip"),
  },
  (t) => [index("sessions_user_idx").on(t.userId, t.revokedAt)],
);

/**
 * Failed sign-ins per email address (stored as a SHA-256 hash, so typos and probes for addresses
 * that don't exist aren't kept in readable form). Five failures in 15 minutes lock that address for
 * 15 minutes, whichever IP the attempts come from.
 */
export const loginThrottle = pgTable("login_throttle", {
  emailHash: text("email_hash").primaryKey(),
  failures: integer("failures").notNull().default(0),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull().defaultNow(),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
});

export type Session = typeof sessions.$inferSelect;

