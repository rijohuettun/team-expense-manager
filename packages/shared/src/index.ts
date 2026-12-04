import { z } from "zod";

// In the browser, zod would otherwise probe for eval() (to speed up checks), which the app's
// Content-Security-Policy forbids and reports. Servers keep the faster mode.
if ("window" in globalThis) z.config({ jitless: true });

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const ROLES = ["admin", "member"] as const;
export type Role = (typeof ROLES)[number];

export const ENTRY_TYPES = ["debit", "credit"] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

export const PROJECT_STATUSES = ["active", "closed"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** Days a deleted project stays in the recycle bin before it is erased. */
export const RECYCLE_BIN_DAYS = 30;

export const DEFAULT_CATEGORIES = [
  "Materials",
  "Labour & wages",
  "Fuel & transport",
  "Tools & consumables",
  "Equipment hire",
  "Misc",
] as const;

// ---------------------------------------------------------------------------
// Money: amounts travel and are stored as integer paise, never floats.
// ---------------------------------------------------------------------------

/** "1,820.50" | "1820.5" | 1820.5 -> 182050. Returns null when not a valid positive amount. */
export function rupeesToPaise(input: string | number): number | null {
  const text = typeof input === "number" ? String(input) : input.replace(/[,\s₹]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
}

const inrWhole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const inrPaise = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 15000000 -> "1,50,000" ; 182050 -> "1,820.50" */
export function formatPaise(paise: number): string {
  return paise % 100 === 0 ? inrWhole.format(paise / 100) : inrPaise.format(paise / 100);
}

/** 15000000 -> "₹ 1,50,000" */
export function formatRupees(paise: number): string {
  const sign = paise < 0 ? "− " : "";
  return `${sign}₹ ${formatPaise(Math.abs(paise))}`;
}

// ---------------------------------------------------------------------------
// Reusable field schemas
// ---------------------------------------------------------------------------

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  // Round-trip check: JavaScript quietly rolls 2026-02-30 over to 2 March, which the database then refuses.
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "Not a real date");

const uuid = z.uuid();
const name = z.string().trim().min(1, "Required").max(120);
const email = z.email().trim().toLowerCase().max(200);
/** New passwords. bcrypt only reads the first 72 bytes, so longer ones would be silently cut. */
export const PASSWORD_MIN_LENGTH = 12;
const utf8Length = (v: string) => {
  let n = 0;
  for (const ch of v) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
};
const password = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `At least ${PASSWORD_MIN_LENGTH} characters. Three or four random words work well`)
  .refine((v) => utf8Length(v) <= 72, "At most 72 characters (fewer with emoji or accented letters)");
const amountPaise = z.number().int().positive().max(1_000_000_000_00); // up to ₹100 crore per entry
const description = z.string().trim().max(500).default("");

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

// Sign-in accepts any length up to the cap, so older, shorter passwords keep working.
export const loginSchema = z.object({ email, password: z.string().min(1).max(200) });
export type LoginInput = z.infer<typeof loginSchema>;

export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1), newPassword: password })
  .refine((v) => v.currentPassword !== v.newPassword, {
    message: "New password must be different",
    path: ["newPassword"],
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

// ---------------------------------------------------------------------------
// Users (admin)
// ---------------------------------------------------------------------------

export const userCreateSchema = z.object({ name, email });
export type UserCreateInput = z.infer<typeof userCreateSchema>;

export const userUpdateSchema = z
  .object({ name, email, isActive: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type UserUpdateInput = z.infer<typeof userUpdateSchema>;

// ---------------------------------------------------------------------------
// Categories (admin)
// ---------------------------------------------------------------------------

export const categoryCreateSchema = z.object({ name: name.max(60) });
export const categoryUpdateSchema = z
  .object({ name: name.max(60), isHidden: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

// ---------------------------------------------------------------------------
// Projects (admin writes, everyone reads)
// ---------------------------------------------------------------------------

export const projectCreateSchema = z.object({
  name,
  siteAddress: z.string().trim().max(300).default(""),
  clientName: z.string().trim().max(160).default(""),
  startDate: isoDate,
});
export type ProjectCreateInput = z.infer<typeof projectCreateSchema>;

export const projectUpdateSchema = z
  .object({
    name,
    siteAddress: z.string().trim().max(300),
    clientName: z.string().trim().max(160),
    startDate: isoDate,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type ProjectUpdateInput = z.infer<typeof projectUpdateSchema>;

export const projectDeleteSchema = z.object({ confirmName: z.string() });

export const projectListQuerySchema = z.object({
  status: z.enum(["active", "closed", "all"]).default("all"),
});

// ---------------------------------------------------------------------------
// Transactions: debit = expense, credit = payment received from the client
// ---------------------------------------------------------------------------

const debitCreate = z.object({
  type: z.literal("debit"),
  projectId: uuid,
  amountPaise,
  entryDate: isoDate,
  description,
  categoryId: uuid,
});

const creditCreate = z.object({
  type: z.literal("credit"),
  projectId: uuid,
  amountPaise,
  entryDate: isoDate,
  description,
  /** Defaults to the project's client when left empty. */
  receivedFrom: z.string().trim().max(160).optional(),
});

export const transactionCreateSchema = z.discriminatedUnion("type", [debitCreate, creditCreate]);
export type TransactionCreateInput = z.infer<typeof transactionCreateSchema>;

/** Type and project cannot change; delete and re-add instead. */
export const transactionUpdateSchema = z
  .object({
    amountPaise,
    entryDate: isoDate,
    description: z.string().trim().max(500),
    categoryId: uuid,
    receivedFrom: z.string().trim().max(160),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type TransactionUpdateInput = z.infer<typeof transactionUpdateSchema>;

export const transactionQuerySchema = z.object({
  projectId: uuid.optional(),
  type: z.enum(ENTRY_TYPES).optional(),
  userId: uuid.optional(),
  categoryId: uuid.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type TransactionQuery = z.infer<typeof transactionQuerySchema>;

export const dashboardQuerySchema = z.object({
  /** Omit for all active projects. */
  projectId: uuid.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

// ---------------------------------------------------------------------------
// Response shapes (what the API returns)
// ---------------------------------------------------------------------------

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  mustChangePassword: boolean;
}

export interface UserDTO {
  id: string;
  name: string;
  role: Role;
  isActive: boolean;
  /** Only returned to the admin. */
  email?: string;
  lastLoginAt?: string | null;
}

export interface CategoryDTO {
  id: string;
  name: string;
  isHidden: boolean;
  /** Only returned to the admin. */
  usageCount?: number;
}

export interface MoneyTotals {
  receivedPaise: number;
  spentPaise: number;
  netPaise: number;
}

export interface ProjectDTO extends MoneyTotals {
  id: string;
  name: string;
  siteAddress: string;
  clientName: string;
  startDate: string;
  status: ProjectStatus;
  closedAt: string | null;
  entryCount: number;
}

export interface DeletedProjectDTO {
  id: string;
  name: string;
  deletedAt: string;
  purgeAt: string;
  entryCount: number;
}

export interface TransactionDTO {
  id: string;
  type: EntryType;
  amountPaise: number;
  entryDate: string;
  description: string;
  receivedFrom: string | null;
  project: { id: string; name: string; status: ProjectStatus };
  user: { id: string; name: string };
  category: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  attachmentCount: number;
  /** Only on the single-entry endpoint. */
  attachments?: AttachmentDTO[];
}

export interface TransactionListDTO {
  items: TransactionDTO[];
  total: number;
  page: number;
  pageSize: number;
  totals: MoneyTotals;
  spentByUser: { userId: string; name: string; spentPaise: number }[];
}

export interface DashboardDTO {
  scope: { projectId: string | null; from: string | null; to: string | null };
  totals: MoneyTotals & { debitCount: number; creditCount: number };
  byPerson: { userId: string; name: string; spentPaise: number }[];
  byCategory: { categoryId: string; name: string; spentPaise: number }[];
  byMonth: { month: string; receivedPaise: number; spentPaise: number }[];
  recent: TransactionDTO[];
}

// ---------------------------------------------------------------------------
// Attachments: receipt photos (debits) and payment proof (credits)
// ---------------------------------------------------------------------------

export const ATTACHMENT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_ENTRY = 5;

export const attachmentUploadSchema = z.object({
  contentType: z.enum(ATTACHMENT_TYPES, { message: "Use a JPG, PNG or WebP photo, or a PDF" }),
  sizeBytes: z.number().int().positive().max(MAX_ATTACHMENT_BYTES, "Files must be 10 MB or smaller"),
  fileName: z.string().trim().max(200).default(""),
});

export const attachmentConfirmSchema = z.object({
  key: z.string().min(1).max(300),
  fileName: z.string().trim().max(200).default(""),
});

export interface AttachmentDTO {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Short-lived link for viewing; ask the API again after it expires. */
  url: string;
  createdAt: string;
}

export interface UploadTargetDTO {
  key: string;
  url: string;
  method: "PUT";
  headers: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

export const REPORT_KINDS = ["individual", "team", "category"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const REPORT_PERIODS = ["day", "month", "project", "range"] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export const reportQuerySchema = z
  .object({
    format: z.enum(["xlsx", "pdf"]),
    kind: z.enum(REPORT_KINDS),
    /** Omit for all projects. */
    projectId: uuid.optional(),
    /** Required for individual reports; optional filter for category-wise. */
    userId: uuid.optional(),
    period: z.enum(REPORT_PERIODS),
    date: isoDate.optional(),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM").optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .superRefine((v, ctx) => {
    const need = (field: string, message: string) => ctx.addIssue({ code: "custom", path: [field], message });
    if (v.kind === "individual" && !v.userId) need("userId", "Pick a person for an individual report");
    if (v.period === "day" && !v.date) need("date", "Pick a day");
    if (v.period === "month" && !v.month) need("month", "Pick a month");
    if (v.period === "project" && !v.projectId) need("projectId", "Pick a project for a whole-project report");
    if (v.period === "range") {
      if (!v.from || !v.to) need("from", "Pick both dates");
      else if (v.from > v.to) need("to", "The end date is before the start date");
    }
  });
export type ReportQuery = z.infer<typeof reportQuerySchema>;

// ---------------------------------------------------------------------------
// Password reset by email
// ---------------------------------------------------------------------------

export const forgotPasswordSchema = z.object({ email });
export const resetPasswordSchema = z.object({ token: z.string().min(20).max(200), newPassword: password });

/** A device this person is signed in on (Account page). */
export interface DeviceSessionDTO {
  id: string;
  device: string;
  ip: string | null;
  signedInAt: string;
  lastSeenAt: string;
  current: boolean;
}

export interface AuthOptionsDTO {
  /** True when an email service is configured, so "Forgot password?" can send a link. */
  passwordResetByEmail: boolean;
}

export interface ApiError {
  error: string;
  message: string;
  issues?: { path: string; message: string }[];
}
