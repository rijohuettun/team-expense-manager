"use client";

import Link from "next/link";
import { Suspense } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { TransactionListDTO } from "@tem/shared";
import { api } from "@/lib/api";
import { shortDate } from "@/lib/dates";
import { keys, useCategories, useProjects, useUsers } from "@/lib/hooks";
import { useUrlState } from "@/lib/url-state";
import { Badge, Button, Card, Empty, Field, Input, PageHeader, Select, Spinner } from "@/components/ui";
import { Money } from "@/components/money";
import { ProjectSelect } from "@/components/project-select";
import { AttachmentCount } from "@/components/attachments";

export default function TransactionsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Transactions />
    </Suspense>
  );
}

function Transactions() {
  const { get, set } = useUrlState();
  const projects = useProjects("all");
  const users = useUsers();
  const categories = useCategories();
  const query = {
    projectId: get("project") || undefined,
    type: get("type") || undefined,
    userId: get("user") || undefined,
    categoryId: get("category") || undefined,
    from: get("from") || undefined,
    to: get("to") || undefined,
    q: get("q") || undefined,
    page: Number(get("page", "1")),
    pageSize: 25,
  };
  const list = useQuery({
    queryKey: keys.transactions(query),
    queryFn: () => api<TransactionListDTO>("/transactions", { query }),
    placeholderData: keepPreviousData,
  });
  const filter = (patch: Record<string, string | undefined>) => set({ ...patch, page: undefined });
  const d = list.data;
  const pages = d ? Math.max(1, Math.ceil(d.total / d.pageSize)) : 1;
  const hasFilters = ["type", "user", "category", "from", "to", "q"].some((k) => get(k));

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Transactions"
        subtitle="Expenses (debit) and client payments (credit)"
        actions={<Link href={query.projectId ? `/transactions/new?project=${query.projectId}` : "/transactions/new"} className="inline-flex min-h-11 items-center rounded-lg border border-accent-edge bg-accent px-4 text-sm font-semibold text-ink hover:bg-accent-dark">+ New entry</Link>}
      />

      <Card className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4">
        <Field label="Project" className="col-span-2 sm:col-span-1">
          {(id) => <ProjectSelect id={id} value={get("project")} onChange={(v) => filter({ project: v })} projects={projects.data ?? []} allLabel="All projects" />}
        </Field>
        <Field label="Type">
          {(id) => (
            <Select id={id} value={get("type")} onChange={(e) => filter({ type: e.target.value })}>
              <option value="">Debit + credit</option>
              <option value="debit">Debit (expenses)</option>
              <option value="credit">Credit (client payments)</option>
            </Select>
          )}
        </Field>
        <Field label="Person">
          {(id) => (
            <Select id={id} value={get("user")} onChange={(e) => filter({ user: e.target.value })}>
              <option value="">Everyone</option>
              {(users.data?.items ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Category">
          {(id) => (
            <Select id={id} value={get("category")} onChange={(e) => filter({ category: e.target.value })}>
              <option value="">All categories</option>
              {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="From">{(id) => <Input id={id} type="date" value={get("from")} onChange={(e) => filter({ from: e.target.value })} />}</Field>
        <Field label="To">{(id) => <Input id={id} type="date" value={get("to")} onChange={(e) => filter({ to: e.target.value })} />}</Field>
        <Field label="Search" className="col-span-2 sm:col-span-1">
          {(id) => <Input id={id} type="search" defaultValue={get("q")} placeholder="Description or payer" onKeyDown={(e) => e.key === "Enter" && filter({ q: e.currentTarget.value })} onBlur={(e) => e.currentTarget.value !== get("q") && filter({ q: e.currentTarget.value })} />}
        </Field>
        {hasFilters && (
          <div className="flex items-end">
            <Button variant="ghost" className="underline" onClick={() => set({ project: get("project") || undefined, type: undefined, user: undefined, category: undefined, from: undefined, to: undefined, q: undefined, page: undefined })}>Clear filters</Button>
          </div>
        )}
      </Card>

      {d && (
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded-full bg-credit px-3 py-1.5 font-semibold text-white">Received <Money paise={d.totals.receivedPaise} /></span>
          <span className="rounded-full bg-brand px-3 py-1.5 font-semibold text-white">Spent <Money paise={d.totals.spentPaise} /></span>
          <span className="rounded-full border-2 border-brand bg-white px-3 py-1 font-semibold">Net <Money paise={d.totals.netPaise} /></span>
          {d.spentByUser.map((u) => (
            <span key={u.userId} className="rounded-full border border-line bg-white px-3 py-1.5">{u.name} <Money paise={u.spentPaise} /></span>
          ))}
        </div>
      )}

      <Card className="overflow-hidden">
        {!d ? (
          list.isError ? <Empty title="Couldn't load entries" /> : <Spinner />
        ) : d.items.length === 0 ? (
          <Empty title="No entries match">Try another project or clear the filters.</Empty>
        ) : (
          <>
            <table className="hidden w-full text-sm md:table">
              <thead className="bg-soft text-left text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Date</th>
                  <th className="px-2 py-2.5 font-medium">Project</th>
                  <th className="px-2 py-2.5 font-medium">Person</th>
                  <th className="px-2 py-2.5 font-medium">Type</th>
                  <th className="px-2 py-2.5 font-medium">Category / from</th>
                  <th className="px-2 py-2.5 font-medium">Description</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {d.items.map((t) => (
                  <tr key={t.id} className="border-t border-line/60 hover:bg-soft">
                    <td className="px-4 py-3 whitespace-nowrap"><Link href={`/transactions/${t.id}`} className="hover:underline">{shortDate(t.entryDate)}</Link></td>
                    <td className="px-2 py-3">{t.project.name}</td>
                    <td className="px-2 py-3">{t.user.name}</td>
                    <td className="px-2 py-3"><Badge tone={t.type === "credit" ? "credit" : "debit"}>{t.type}</Badge></td>
                    <td className="px-2 py-3 text-muted">{t.type === "debit" ? t.category?.name : t.receivedFrom}</td>
                    <td className="max-w-64 px-2 py-3">
                      <div className="flex items-center gap-2">
                        <Link href={`/transactions/${t.id}`} className="truncate hover:underline">{t.description || "—"}</Link>
                        <AttachmentCount count={t.attachmentCount} className="shrink-0" />
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold"><Money paise={t.amountPaise} type={t.type} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line/60 md:hidden">
              {d.items.map((t) => (
                <li key={t.id}>
                  <Link href={`/transactions/${t.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-soft">
                    <Badge tone={t.type === "credit" ? "credit" : "debit"}>{t.type}</Badge>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{t.description || (t.type === "credit" ? "Client payment" : t.category?.name)}</p>
                      <p className="flex items-center gap-1.5 text-xs text-muted">
                        <span className="truncate">{shortDate(t.entryDate)} · {t.project.name} · {t.user.name}</span>
                        <AttachmentCount count={t.attachmentCount} className="shrink-0" />
                      </p>
                    </div>
                    <Money paise={t.amountPaise} type={t.type} className="text-sm font-semibold" />
                  </Link>
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-2 border-t border-line px-4 py-3 text-xs text-muted">
              <span className="flex-1">{d.total} entr{d.total === 1 ? "y" : "ies"} · page {d.page} of {pages}</span>
              <Button size="sm" variant="secondary" disabled={d.page <= 1} onClick={() => set({ page: String(d.page - 1) })}>Previous</Button>
              <Button size="sm" variant="secondary" disabled={d.page >= pages} onClick={() => set({ page: String(d.page + 1) })}>Next</Button>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
