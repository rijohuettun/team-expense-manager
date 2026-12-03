"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TransactionDTO } from "@tem/shared";
import { api } from "@/lib/api";
import { dateLabel } from "@/lib/dates";
import { keys } from "@/lib/hooks";
import { Alert, Button, Card, Empty, Modal, PageHeader, Spinner } from "@/components/ui";
import { EntryForm } from "@/components/entry-form";
import { Money } from "@/components/money";
import { attachmentLabel, EntryAttachments } from "@/components/attachments";

export default function EntryPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [uploadFailed, setUploadFailed] = useState(false);
  useEffect(() => setUploadFailed(new URLSearchParams(window.location.search).get("upload") === "failed"), []);
  const entry = useQuery({
    queryKey: keys.transaction(id),
    queryFn: () => api<{ transaction: TransactionDTO }>(`/transactions/${id}`).then((r) => r.transaction),
  });
  const remove = useMutation({
    mutationFn: () => api(`/transactions/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
      router.push(`/transactions?project=${entry.data?.project.id ?? ""}`);
    },
  });

  if (entry.isPending) return <Spinner />;
  if (!entry.data) return <Empty title="Entry not found">It may have been deleted.</Empty>;
  const t = entry.data;

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <PageHeader
        title={t.canEdit ? "Edit entry" : "Entry"}
        subtitle={`Recorded by ${t.user.name} · ${dateLabel(t.entryDate)}`}
        actions={t.canEdit && <Button variant="secondary" onClick={() => setConfirmDelete(true)}>Delete</Button>}
      />
      {uploadFailed && <Alert>The entry was saved, but some files didn't upload. Add them again below.</Alert>}
      <Card className="p-5 sm:p-6">
        {t.canEdit ? (
          <EntryForm existing={t} />
        ) : (
          <dl className="flex flex-col divide-y divide-zinc-100 text-sm">
            <Row k="Amount" v={<Money paise={t.amountPaise} type={t.type} className="text-lg font-bold" />} />
            <Row k="Type" v={t.type === "credit" ? "Credit · payment from client" : "Debit · expense"} />
            <Row k="Project" v={t.project.name} />
            {t.type === "debit" ? <Row k="Category" v={t.category?.name ?? "—"} /> : <Row k="Received from" v={t.receivedFrom ?? "—"} />}
            <Row k="Description" v={t.description || "—"} />
            <Row k="Date" v={dateLabel(t.entryDate)} />
            <Row k="Logged by" v={t.user.name} />
          </dl>
        )}
        <div className={t.canEdit || (t.attachments?.length ?? 0) > 0 ? "mt-5 border-t border-zinc-100 pt-5" : undefined}>
          <EntryAttachments
            entryId={t.id}
            attachments={t.attachments ?? []}
            canEdit={t.canEdit}
            label={attachmentLabel(t.type)}
            onChanged={() => {
              setUploadFailed(false);
              qc.invalidateQueries({ queryKey: keys.transaction(id) });
              qc.invalidateQueries({ queryKey: ["transactions"] });
              qc.invalidateQueries({ queryKey: ["dashboard"] });
            }}
          />
        </div>
      </Card>
      {!t.canEdit && (
        <p className="text-center text-xs text-muted">
          {t.project.status === "closed"
            ? `${t.project.name} is closed, so its entries can't be changed.`
            : "Only the person who recorded this entry, or the admin, can change it."}
        </p>
      )}
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete this entry?">
        <p className="text-sm text-muted">It will be removed from lists, dashboards and reports.</p>
        {remove.error && <Alert>{remove.error.message}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirmDelete(false)}>Cancel</Button>
          <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>Delete entry</Button>
        </div>
      </Modal>
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <dt className="text-muted">{k}</dt>
      <dd className="text-right">{v}</dd>
    </div>
  );
}
