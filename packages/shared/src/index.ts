import { z } from "zod";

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
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "Not a real date");

const uuid = z.uuid();
const name = z.string().trim().min(1, "Required").max(120);
const email = z.email().trim().toLowerCase().max(200);
const password = z.string().min(8, "At least 8 characters").max(200);
const amountPaise = z.number().int().positive().max(1_000_000_000_00); // up to ₹100 crore per entry
const description = z.string().trim().max(500).default("");

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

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

export interface ApiError {
  error: string;
  message: string;
  issues?: { path: string; message: string }[];
}
