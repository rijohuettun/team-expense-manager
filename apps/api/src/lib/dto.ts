import type { TransactionDTO, ProjectStatus, EntryType } from "@tem/shared";

export interface TransactionRow {
  id: string;
  type: EntryType;
  amountPaise: number;
  entryDate: string;
  description: string;
  receivedFrom: string | null;
  createdAt: Date;
  updatedAt: Date;
  projectId: string;
  projectName: string;
  projectStatus: ProjectStatus;
  userId: string;
  userName: string;
  categoryId: string | null;
  categoryName: string | null;
}

export function toTransactionDTO(r: TransactionRow, viewer: { id: string; role: string }, attachmentCount = 0): TransactionDTO {
  return {
    id: r.id,
    type: r.type,
    amountPaise: Number(r.amountPaise),
    entryDate: r.entryDate,
    description: r.description,
    receivedFrom: r.receivedFrom,
    project: { id: r.projectId, name: r.projectName, status: r.projectStatus },
    user: { id: r.userId, name: r.userName },
    category: r.categoryId ? { id: r.categoryId, name: r.categoryName ?? "" } : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    canEdit: r.projectStatus === "active" && (viewer.role === "admin" || viewer.id === r.userId),
    attachmentCount,
  };
}

export const toNumber = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
