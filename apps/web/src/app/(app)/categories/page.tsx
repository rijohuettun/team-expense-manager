"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CategoryDTO } from "@tem/shared";
import { api } from "@/lib/api";
import { keys, useCategories, useMe } from "@/lib/hooks";
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, Spinner } from "@/components/ui";

export default function CategoriesPage() {
  const me = useMe();
  const categories = useCategories();
  const qc = useQueryClient();
  const [renaming, setRenaming] = useState<CategoryDTO | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: keys.categories });
  const add = useMutation({ mutationFn: (name: string) => api("/categories", { method: "POST", body: { name } }), onSuccess: refresh });
  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; name?: string; isHidden?: boolean }) => api(`/categories/${id}`, { method: "PATCH", body }),
    onSuccess: () => { refresh(); setRenaming(null); },
  });

  if (me.data?.role !== "admin") return <Alert tone="info">Only the admin can manage categories.</Alert>;

  function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const name = String(new FormData(form).get("name")).trim();
    if (name) add.mutate(name, { onSuccess: () => form.reset() });
  }

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <PageHeader title="Categories" subtitle="Used for expenses (debits). Add new ones as the team needs them." />
      <Card className="p-4">
        <form onSubmit={onAdd} className="flex items-end gap-2">
          <Field label="New category" className="flex-1">{(id) => <Input id={id} name="name" placeholder="e.g. Scaffolding hire" maxLength={60} />}</Field>
          <Button type="submit" loading={add.isPending}>Add</Button>
        </form>
        {add.error && <div className="pt-3"><Alert>{add.error.message}</Alert></div>}
      </Card>
      {update.error && !renaming && <Alert>{update.error.message}</Alert>}
      {!categories.data ? <Spinner /> : (
        <Card className="divide-y divide-zinc-100">
          {categories.data.map((c) => (
            <div key={c.id} className="flex items-center gap-3 px-4 py-3">
              <span className={c.isHidden ? "flex-1 text-muted" : "flex-1"}>{c.name}</span>
              {c.isHidden && <Badge tone="muted">hidden</Badge>}
              <span className="text-xs text-muted">{c.usageCount ?? 0} entries</span>
              <Button size="sm" variant="ghost" className="underline" onClick={() => setRenaming(c)}>Rename</Button>
              <Button size="sm" variant="ghost" className="underline" onClick={() => update.mutate({ id: c.id, isHidden: !c.isHidden })}>{c.isHidden ? "Show again" : "Hide"}</Button>
            </div>
          ))}
        </Card>
      )}
      <p className="text-xs text-muted">A category in use can be hidden from new entries but not deleted, so old reports stay correct.</p>
      {renaming && (
        <Modal open onClose={() => setRenaming(null)} title={`Rename ${renaming.name}`}>
          <form
            onSubmit={(e) => { e.preventDefault(); update.mutate({ id: renaming.id, name: String(new FormData(e.currentTarget).get("name")) }); }}
            className="flex flex-col gap-4"
          >
            {update.error && <Alert>{update.error.message}</Alert>}
            <Field label="Name">{(id) => <Input id={id} name="name" defaultValue={renaming.name} required maxLength={60} />}</Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setRenaming(null)}>Cancel</Button>
              <Button type="submit" loading={update.isPending}>Save</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
