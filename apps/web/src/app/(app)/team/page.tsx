"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { UserDTO } from "@tem/shared";
import { api } from "@/lib/api";
import { keys, useAdminOnly, useUsers } from "@/lib/hooks";
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, Spinner } from "@/components/ui";

type Dialog = { kind: "add" } | { kind: "edit"; user: UserDTO } | { kind: "password"; name: string; password: string } | { kind: "signedOut"; name: string } | null;

export default function TeamPage() {
  const isAdmin = useAdminOnly();
  const users = useUsers();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<Dialog>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: keys.users });
  const toggle = useMutation({
    mutationFn: (u: UserDTO) => api(`/users/${u.id}`, { method: "PATCH", body: { isActive: !u.isActive } }),
    onSuccess: refresh,
  });
  const reset = useMutation({
    mutationFn: (u: UserDTO) => api<{ tempPassword: string }>(`/users/${u.id}/reset-password`, { method: "POST", body: {} }).then((r) => ({ name: u.name, password: r.tempPassword })),
    onSuccess: (r) => setDialog({ kind: "password", ...r }),
  });
  const signOut = useMutation({
    mutationFn: (u: UserDTO) => api(`/users/${u.id}/sign-out`, { method: "POST", body: {} }).then(() => u.name),
    onSuccess: (name) => setDialog({ kind: "signedOut", name }),
  });

  if (!isAdmin || !users.data) return <Spinner />;
  const { items, seatLimit, seatsUsed } = users.data;
  const full = seatsUsed >= seatLimit;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Team & access"
        subtitle={`${seatsUsed} of ${seatLimit} accounts in use`}
        actions={<Button disabled={full} title={full ? "All accounts in your package are in use" : undefined} onClick={() => setDialog({ kind: "add" })}>+ Add member</Button>}
      />
      {(toggle.error || reset.error || signOut.error) && <Alert>{(toggle.error ?? reset.error ?? signOut.error)!.message}</Alert>}
      <Card className="divide-y divide-line/60">
        {items.map((u) => (
          <div key={u.id} className="flex flex-wrap items-center gap-3 p-4">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="font-semibold">{u.name}</p>
                <Badge tone={u.role === "admin" ? "dark" : "neutral"}>{u.role}</Badge>
                {!u.isActive && <Badge tone="muted">switched off</Badge>}
              </div>
              <p className="text-xs text-muted">{u.email} · {u.lastLoginAt ? `last signed in ${new Date(u.lastLoginAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}` : "never signed in"}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: "edit", user: u })}>Edit details</Button>
              {u.role !== "admin" && (
                <>
                  <Button size="sm" variant="secondary" loading={reset.isPending && reset.variables?.id === u.id} onClick={() => reset.mutate(u)}>Reset password</Button>
                  <Button size="sm" variant="secondary" loading={signOut.isPending && signOut.variables?.id === u.id} onClick={() => signOut.mutate(u)} title="Ends every sign-in this person has, for a lost phone or a password that may have leaked">Sign out everywhere</Button>
                  <Button size="sm" variant="secondary" loading={toggle.isPending && toggle.variables?.id === u.id} onClick={() => toggle.mutate(u)}>{u.isActive ? "Switch off" : "Switch on"}</Button>
                </>
              )}
            </div>
          </div>
        ))}
      </Card>
      <Card className="flex flex-col gap-1 p-4 text-sm text-muted">
        <p className="font-semibold text-ink">What each role can do</p>
        <p>Member: record expenses and client payments on any active project, edit or delete their own entries, view everything.</p>
        <p>Admin: everything a member can, plus projects, categories, accounts and any entry.</p>
      </Card>

      {dialog?.kind === "add" && <MemberModal onClose={() => setDialog(null)} onCreated={(name, password) => { refresh(); setDialog({ kind: "password", name, password }); }} />}
      {dialog?.kind === "edit" && <MemberModal user={dialog.user} onClose={() => setDialog(null)} onCreated={() => { refresh(); setDialog(null); }} />}
      {dialog?.kind === "password" && (
        <Modal open onClose={() => setDialog(null)} title={`Temporary password for ${dialog.name}`}>
          <p className="text-sm text-muted">Share it privately. They'll be asked to choose their own password when they sign in. It won't be shown again.</p>
          <p className="num rounded-lg bg-soft px-4 py-3 text-center text-lg font-bold tracking-wide select-all">{dialog.password}</p>
          <div className="flex justify-end"><Button onClick={() => setDialog(null)}>Done</Button></div>
        </Modal>
      )}
      {dialog?.kind === "signedOut" && (
        <Modal open onClose={() => setDialog(null)} title={`${dialog.name} is signed out everywhere`}>
          <p className="text-sm text-muted">
            Every phone and browser they were signed in on now asks for the password again. If you think
            someone else knows their password, use Reset password as well.
          </p>
          <div className="flex justify-end"><Button onClick={() => setDialog(null)}>Done</Button></div>
        </Modal>
      )}
    </div>
  );
}

function MemberModal({ user, onClose, onCreated }: { user?: UserDTO; onClose: () => void; onCreated: (name: string, password: string) => void }) {
  const save = useMutation({
    mutationFn: (body: { name: string; email: string }) =>
      user
        ? api(`/users/${user.id}`, { method: "PATCH", body }).then(() => ({ tempPassword: "" }))
        : api<{ tempPassword: string }>("/users", { method: "POST", body }),
    onSuccess: (r, body) => onCreated(body.name, r.tempPassword),
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    save.mutate({ name: String(f.get("name")), email: String(f.get("email")) });
  }
  return (
    <Modal open onClose={onClose} title={user ? `Edit ${user.name}` : "Add member"}>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        {save.error && <Alert>{save.error.message}</Alert>}
        <Field label="Name">{(id) => <Input id={id} name="name" defaultValue={user?.name} required maxLength={120} />}</Field>
        <Field label="Email" hint={user ? undefined : "Used to sign in. A temporary password is shown next."}>{(id) => <Input id={id} name="email" type="email" defaultValue={user?.email} required />}</Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>{user ? "Save" : "Add member"}</Button>
        </div>
      </form>
    </Modal>
  );
}
