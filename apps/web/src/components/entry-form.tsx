"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { formatPaise, rupeesToPaise, type EntryType, type TransactionDTO } from "@tem/shared";
import { ApiRequestError, api } from "@/lib/api";
import { todayISO } from "@/lib/dates";
import { useCategories, useProjects } from "@/lib/hooks";
import { Alert, Badge, Button, Field, Input, Segmented, Select } from "./ui";
import { attachmentLabel, PendingAttachments, uploadFile, type PendingFile } from "./attachments";

/** New entry (debit or credit) or edit of an existing one. */
export function EntryForm({ existing, defaultProjectId }: { existing?: TransactionDTO; defaultProjectId?: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const projects = useProjects("active");
  const categories = useCategories();

  const [type, setType] = useState<EntryType>(existing?.type ?? "debit");
  const [projectId, setProjectId] = useState(existing?.project.id ?? defaultProjectId ?? "");
  // formatPaise gives "18,640.75" rather than "18640.75"; rupeesToPaise reads it back.
  const [amount, setAmount] = useState(existing ? formatPaise(existing.amountPaise) : "");
  const [entryDate, setEntryDate] = useState(existing?.entryDate ?? todayISO());
  const [categoryId, setCategoryId] = useState(existing?.category?.id ?? "");
  const [receivedFrom, setReceivedFrom] = useState(existing?.receivedFrom ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [progress, setProgress] = useState("");

  const project = useMemo(() => projects.data?.find((p) => p.id === projectId), [projects.data, projectId]);
  const activeProjects = projects.data ?? [];

  const save = useMutation({
    mutationFn: async (body: Record<string, unknown>) => {
      const { transaction } = existing
        ? await api<{ transaction: TransactionDTO }>(`/transactions/${existing.id}`, { method: "PATCH", body })
        : await api<{ transaction: TransactionDTO }>("/transactions", { method: "POST", body });
      // The entry is saved first; files follow. A failed upload leaves the entry in place.
      let failed = 0;
      for (const [i, f] of files.entries()) {
        setProgress(`Uploading ${i + 1} of ${files.length}…`);
        try {
          await uploadFile(transaction.id, f);
        } catch {
          failed++;
        }
      }
      setProgress("");
      return { transaction, failed };
    },
    onSuccess: ({ transaction, failed }) => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
      if (files.length) qc.invalidateQueries({ queryKey: ["transaction", transaction.id] });
      else qc.setQueryData(["transaction", transaction.id], transaction);
      router.push(failed ? `/transactions/${transaction.id}?upload=failed` : `/transactions?project=${transaction.project.id}`);
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && err.issues) {
        setFieldErrors(Object.fromEntries(err.issues.map((i) => [i.path, i.message])));
      }
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const errors: Record<string, string> = {};
    const amountPaise = rupeesToPaise(amount);
    if (!existing && !projectId) errors.projectId = "Pick a project";
    if (!amountPaise) errors.amountPaise = "Enter an amount above zero, e.g. 1820 or 1820.50";
    if (type === "debit" && !categoryId) errors.categoryId = "Pick a category";
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    const body: Record<string, unknown> = { amountPaise, entryDate, description };
    if (type === "debit") body.categoryId = categoryId;
    else body.receivedFrom = receivedFrom;
    if (!existing) Object.assign(body, { type, projectId });
    save.mutate(body);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      {save.error && !Object.keys(fieldErrors).length && <Alert>{save.error.message}</Alert>}

      {existing ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={existing.type === "credit" ? "credit" : "neutral"}>{existing.type === "credit" ? "Credit · from client" : "Debit · expense"}</Badge>
          <span className="text-muted">on</span>
          <span className="font-semibold">{existing.project.name}</span>
        </div>
      ) : (
        <>
          <Segmented
            label="Entry type"
            value={type}
            onChange={setType}
            options={[
              { value: "debit", label: "Debit · expense" },
              { value: "credit", label: "Credit · from client" },
            ]}
          />
          <Field label="Project" error={fieldErrors.projectId} hint={activeProjects.length === 0 && !projects.isPending ? "No active projects. The admin needs to create one first." : undefined}>
            {(id) => (
              <Select id={id} value={projectId} onChange={(e) => setProjectId(e.target.value)} required>
                <option value="">Choose a project</option>
                {activeProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            )}
          </Field>
        </>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
        <Field label="Amount (₹)" error={fieldErrors.amountPaise} className="sm:col-span-3">
          {(id) => (
            <Input id={id} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" autoComplete="off" className="num text-xl font-bold" required />
          )}
        </Field>
        <Field label="Date" error={fieldErrors.entryDate} className="sm:col-span-2">
          {(id) => <Input id={id} type="date" value={entryDate} max={todayISO()} onChange={(e) => setEntryDate(e.target.value)} required />}
        </Field>
      </div>

      {type === "debit" ? (
        <Field label="Category" error={fieldErrors.categoryId}>
          {(id) => (
            <Select id={id} value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>
              <option value="">Choose a category</option>
              {(categories.data ?? []).filter((c) => !c.isHidden || c.id === categoryId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}
        </Field>
      ) : (
        <Field label="Received from" hint={project?.clientName ? `Leave blank to use the project's client, ${project.clientName}` : "Who paid"} error={fieldErrors.receivedFrom}>
          {(id) => <Input id={id} value={receivedFrom} onChange={(e) => setReceivedFrom(e.target.value)} placeholder={project?.clientName || "Client name"} />}
        </Field>
      )}

      <Field label="Description" error={fieldErrors.description}>
        {(id) => (
          <Input
            id={id}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={type === "debit" ? "What was it for?" : "e.g. 3rd instalment, bank transfer"}
            maxLength={500}
          />
        )}
      </Field>

      {!existing && <PendingAttachments files={files} onChange={setFiles} label={attachmentLabel(type)} />}

      <div className="flex gap-3 pt-1">
        <Button type="submit" loading={save.isPending} className="min-h-12 flex-1 text-base">{progress || (existing ? "Save changes" : "Save entry")}</Button>
        <Button type="button" variant="secondary" className="min-h-12" onClick={() => router.back()}>Cancel</Button>
      </div>
    </form>
  );
}
