"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DeletedProjectDTO, ProjectDTO } from "@tem/shared";
import { api } from "@/lib/api";
import { dateLabel, todayISO } from "@/lib/dates";
import { keys, useMe, useProjects } from "@/lib/hooks";
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Spinner } from "@/components/ui";
import { Money } from "@/components/money";

type Dialog = { kind: "create" } | { kind: "edit"; project: ProjectDTO } | { kind: "delete"; project: ProjectDTO } | null;

export default function ProjectsPage() {
  const me = useMe();
  const isAdmin = me.data?.role === "admin";
  const projects = useProjects("all");
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<Dialog>(null);
  const deleted = useQuery({
    queryKey: keys.deletedProjects,
    queryFn: () => api<{ items: DeletedProjectDTO[] }>("/projects/deleted").then((r) => r.items),
    enabled: isAdmin,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["projects"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
    qc.invalidateQueries({ queryKey: ["transactions"] });
  };
  const action = useMutation({
    mutationFn: ({ id, verb }: { id: string; verb: "close" | "reopen" | "restore" }) => api(`/projects/${id}/${verb}`, { method: "POST" }),
    onSuccess: refresh,
  });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Projects"
        subtitle="Each construction site is a project. Every entry belongs to one project."
        actions={isAdmin && <Button onClick={() => setDialog({ kind: "create" })}>+ New project</Button>}
      />
      {action.error && <Alert>{action.error.message}</Alert>}

      {projects.isPending ? <Spinner /> : (projects.data ?? []).length === 0 ? (
        <Card><Empty title="No projects yet">{isAdmin ? "Create one for each construction site." : "The admin creates one for each construction site."}</Empty></Card>
      ) : (
        <div className="grid gap-3">
          {projects.data!.map((p) => (
            <Card key={p.id} className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold">{p.name}</h2>
                  <Badge tone={p.status === "active" ? "active" : "muted"}>{p.status}</Badge>
                </div>
                <p className="text-xs text-muted">
                  {[p.clientName && `Client: ${p.clientName}`, p.siteAddress, `Since ${dateLabel(p.startDate)}`, p.closedAt && `Closed ${dateLabel(p.closedAt.slice(0, 10))}`].filter(Boolean).join(" · ")}
                </p>
              </div>
              <dl className="grid grid-cols-3 gap-4 text-sm lg:w-96">
                <div><dt className="text-xs text-muted">Received</dt><dd className="font-semibold"><Money paise={p.receivedPaise} /></dd></div>
                <div><dt className="text-xs text-muted">Spent</dt><dd className="font-semibold"><Money paise={p.spentPaise} /></dd></div>
                <div><dt className="text-xs text-muted">Net</dt><dd className="font-bold"><Money paise={p.netPaise} /></dd></div>
              </dl>
              <div className="flex flex-wrap gap-2">
                <Link href={`/transactions?project=${p.id}`} className="inline-flex min-h-9 items-center rounded-lg border border-line bg-white px-3 text-xs font-semibold hover:bg-soft">Entries ({p.entryCount})</Link>
                {isAdmin && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: "edit", project: p })}>Edit</Button>
                    {p.status === "active" ? (
                      <Button size="sm" variant="secondary" loading={action.isPending && action.variables?.id === p.id} onClick={() => action.mutate({ id: p.id, verb: "close" })}>Close project</Button>
                    ) : (
                      <>
                        <Button size="sm" variant="secondary" onClick={() => action.mutate({ id: p.id, verb: "reopen" })}>Reopen</Button>
                        <Button size="sm" variant="secondary" className="border-danger/40 text-danger hover:bg-danger-soft" onClick={() => setDialog({ kind: "delete", project: p })}>Delete…</Button>
                      </>
                    )}
                  </>
                )}
              </div>
            </Card>
          ))}
          {isAdmin && <p className="text-xs text-muted">Closed projects take no new entries but stay in dashboards and reports. A project can only be deleted after it is closed.</p>}
        </div>
      )}

      {isAdmin && (deleted.data?.length ?? 0) > 0 && (
        <Card className="flex flex-col gap-2 p-5">
          <h2 className="text-[15px] font-semibold">Recently deleted</h2>
          {deleted.data!.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-3 border-t border-line/60 py-3 first:border-0">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{p.name}</p>
                <p className="text-xs text-muted">{p.entryCount} entries · deleted {dateLabel(p.deletedAt.slice(0, 10))} · erased for good on {dateLabel(p.purgeAt.slice(0, 10))}</p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => action.mutate({ id: p.id, verb: "restore" })}>Restore</Button>
            </div>
          ))}
        </Card>
      )}

      {dialog?.kind === "create" && <ProjectFormModal onClose={() => setDialog(null)} onSaved={refresh} />}
      {dialog?.kind === "edit" && <ProjectFormModal project={dialog.project} onClose={() => setDialog(null)} onSaved={refresh} />}
      {dialog?.kind === "delete" && <DeleteProjectModal project={dialog.project} onClose={() => setDialog(null)} onDeleted={refresh} />}
    </div>
  );
}

function ProjectFormModal({ project, onClose, onSaved }: { project?: ProjectDTO; onClose: () => void; onSaved: () => void }) {
  const save = useMutation({
    mutationFn: (body: Record<string, string>) =>
      project ? api(`/projects/${project.id}`, { method: "PATCH", body }) : api("/projects", { method: "POST", body }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    save.mutate({
      name: String(f.get("name")),
      siteAddress: String(f.get("siteAddress")),
      clientName: String(f.get("clientName")),
      startDate: String(f.get("startDate")),
    });
  }
  return (
    <Modal open onClose={onClose} title={project ? `Edit ${project.name}` : "New project"}>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        {save.error && <Alert>{save.error.message}</Alert>}
        <Field label="Project name">{(id) => <Input id={id} name="name" defaultValue={project?.name} placeholder="e.g. Hilltop Residence" required maxLength={120} />}</Field>
        <Field label="Site address">{(id) => <Input id={id} name="siteAddress" defaultValue={project?.siteAddress} maxLength={300} />}</Field>
        <Field label="Client name" hint="Filled in as 'Received from' on client payments">{(id) => <Input id={id} name="clientName" defaultValue={project?.clientName} maxLength={160} />}</Field>
        <Field label="Start date" hint="Start of the 'whole project' period in reports">{(id) => <Input id={id} name="startDate" type="date" defaultValue={project?.startDate ?? todayISO()} required />}</Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>{project ? "Save" : "Create project"}</Button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteProjectModal({ project, onClose, onDeleted }: { project: ProjectDTO; onClose: () => void; onDeleted: () => void }) {
  const [typed, setTyped] = useState("");
  const remove = useMutation({
    mutationFn: () => api(`/projects/${project.id}`, { method: "DELETE", body: { confirmName: typed } }),
    onSuccess: () => {
      onDeleted();
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title={`Delete ${project.name}?`}>
      <p className="text-sm leading-relaxed text-muted">
        The project and its {project.entryCount} entries move to Recently deleted and drop out of dashboards and reports.
        You can restore everything for 30 days. After that they are erased for good.
      </p>
      {remove.error && <Alert>{remove.error.message}</Alert>}
      <Field label="Type the project name to confirm">
        {(id) => <Input id={id} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={project.name} autoComplete="off" />}
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="danger" disabled={typed.trim() !== project.name} loading={remove.isPending} onClick={() => remove.mutate()}>Move to Recently deleted</Button>
      </div>
    </Modal>
  );
}
