"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DashboardDTO } from "@tem/shared";
import { formatPaise } from "@tem/shared";
import { api } from "@/lib/api";
import { currentMonth, monthLabel, monthRange, recentMonths, shortDate } from "@/lib/dates";
import { keys, useProjects } from "@/lib/hooks";
import { useUrlState } from "@/lib/url-state";
import { Badge, Card, Empty, Field, PageHeader, Select, Spinner, cx } from "@/components/ui";
import { Money } from "@/components/money";
import { ProjectSelect } from "@/components/project-select";
import { AttachmentCount } from "@/components/attachments";

export default function DashboardPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Dashboard />
    </Suspense>
  );
}

function Dashboard() {
  const { get, set } = useUrlState();
  const projectId = get("project");
  const month = get("month", currentMonth());
  const range = month === "all" ? {} : monthRange(month);
  const projects = useProjects("all");
  const query = { projectId: projectId || undefined, ...range };
  const dash = useQuery({
    queryKey: keys.dashboard(query),
    queryFn: () => api<DashboardDTO>("/dashboard", { query }),
  });

  const d = dash.data;
  const maxPerson = Math.max(1, ...(d?.byPerson.map((p) => p.spentPaise) ?? [1]));
  const maxCat = Math.max(1, ...(d?.byCategory.map((c) => c.spentPaise) ?? [1]));
  const maxMonth = Math.max(1, ...(d?.byMonth.flatMap((m) => [m.receivedPaise, m.spentPaise]) ?? [1]));
  const newEntryHref = projectId ? `/transactions/new?project=${projectId}` : "/transactions/new";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Dashboard"
        actions={
          <>
            <Field label="Project" className="w-full sm:w-60">
              {(id) => <ProjectSelect id={id} value={projectId} onChange={(v) => set({ project: v })} projects={projects.data ?? []} />}
            </Field>
            <Field label="Period" className="w-full sm:w-52">
              {(id) => (
                <Select id={id} value={month} onChange={(e) => set({ month: e.target.value === currentMonth() ? undefined : e.target.value })}>
                  {recentMonths(12).map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
                  <option value="all">All time</option>
                </Select>
              )}
            </Field>
            <Link href={newEntryHref} className="hidden min-h-11 items-center rounded-lg border border-accent-edge bg-accent px-4 text-sm font-semibold text-ink hover:bg-accent-dark lg:inline-flex">+ Add entry</Link>
          </>
        }
      />

      {!d ? (
        dash.isError ? <Empty title="Couldn't load the dashboard">Try again in a moment.</Empty> : <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
            <Kpi label="Received from client" value={<Money paise={d.totals.receivedPaise} />} note={`${d.totals.creditCount} payment${d.totals.creditCount === 1 ? "" : "s"}`} />
            <Kpi label="Spent" value={<Money paise={d.totals.spentPaise} />} note={`${d.totals.debitCount} expense${d.totals.debitCount === 1 ? "" : "s"}`} />
            <Kpi label="Net (received − spent)" value={<Money paise={d.totals.netPaise} />} note={month === "all" ? "All time" : monthLabel(month)} strong />
            <Kpi label="Entries" value={<span className="num">{d.totals.debitCount + d.totals.creditCount}</span>} note={projectId ? "This project" : "Active projects"} />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="flex min-w-0 flex-col gap-4 p-5">
              <h2 className="text-[15px] font-semibold">Spend by person</h2>
              {d.byPerson.length === 0 ? <p className="text-sm text-muted">No expenses yet.</p> : d.byPerson.map((p) => (
                <Bar key={p.userId} label={p.name} value={formatPaise(p.spentPaise)} pct={(p.spentPaise / maxPerson) * 100} />
              ))}
            </Card>
            <Card className="flex min-w-0 flex-col gap-4 p-5">
              <h2 className="text-[15px] font-semibold">Spend by category</h2>
              {d.byCategory.length === 0 ? <p className="text-sm text-muted">No expenses yet.</p> : d.byCategory.map((c) => (
                <Bar key={c.categoryId} label={c.name} value={formatPaise(c.spentPaise)} pct={(c.spentPaise / maxCat) * 100} />
              ))}
            </Card>
            <Card className="flex min-w-0 flex-col gap-3 p-5">
              <div className="flex items-center gap-3">
                <h2 className="flex-1 text-[15px] font-semibold">Received vs spent</h2>
                <Legend swatch="bg-credit" label="Received" />
                <Legend swatch="bg-brand" label="Spent" />
              </div>
              <div className="flex h-36 items-end gap-2 border-b border-line" role="img" aria-label="Received and spent for the last six months">
                {d.byMonth.map((m) => (
                  <div key={m.month} className="flex h-full flex-1 items-end gap-0.5" title={`${monthLabel(m.month)}: received ₹${formatPaise(m.receivedPaise)}, spent ₹${formatPaise(m.spentPaise)}`}>
                    <div className="flex-1 rounded-t bg-credit" style={{ height: `${(m.receivedPaise / maxMonth) * 100}%` }} />
                    <div className="flex-1 rounded-t bg-brand" style={{ height: `${(m.spentPaise / maxMonth) * 100}%` }} />
                  </div>
                ))}
              </div>
              <div className="flex gap-2 text-[11px] text-muted">
                {d.byMonth.map((m) => <span key={m.month} className="flex-1 text-center">{monthLabel(m.month, "short")}</span>)}
              </div>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="flex min-w-0 flex-col gap-2 p-5 lg:col-span-3">
              <div className="flex items-center gap-3">
                <h2 className="flex-1 text-[15px] font-semibold">Projects at a glance · to date</h2>
                <Link href="/projects" className="text-sm text-brand underline">All projects</Link>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-sm">
                  <thead className="text-left text-muted">
                    <tr className="border-b border-line">
                      <th className="py-2 font-medium">Project</th>
                      <th className="py-2 font-medium">Status</th>
                      <th className="py-2 text-right font-medium">Received</th>
                      <th className="py-2 text-right font-medium">Spent</th>
                      <th className="py-2 text-right font-medium">Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(projects.data ?? []).map((p) => (
                      <tr key={p.id} className="border-b border-line/60 last:border-0">
                        <td className="py-2.5 font-semibold"><button className="text-left hover:underline" onClick={() => set({ project: p.id })}>{p.name}</button></td>
                        <td className="py-2.5"><Badge tone={p.status === "active" ? "active" : "muted"}>{p.status}</Badge></td>
                        <td className="py-2.5 text-right"><Money paise={p.receivedPaise} /></td>
                        <td className="py-2.5 text-right"><Money paise={p.spentPaise} /></td>
                        <td className="py-2.5 text-right font-semibold"><Money paise={p.netPaise} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {projects.data?.length === 0 && <Empty title="No projects yet">The admin creates one for each construction site.</Empty>}
              </div>
            </Card>
            <Card className="flex min-w-0 flex-col p-5 lg:col-span-2">
              <div className="flex items-center gap-3 pb-2">
                <h2 className="flex-1 text-[15px] font-semibold">Recent entries</h2>
                <Link href={projectId ? `/transactions?project=${projectId}` : "/transactions"} className="text-sm text-brand underline">View all</Link>
              </div>
              {d.recent.length === 0 ? <Empty title="Nothing recorded in this period" /> : d.recent.map((t) => (
                <Link key={t.id} href={`/transactions/${t.id}`} className="flex items-center gap-3 border-b border-line/60 py-2.5 last:border-0 hover:bg-soft">
                  <Badge tone={t.type === "credit" ? "credit" : "debit"}>{t.type}</Badge>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{t.description || (t.type === "credit" ? "Client payment" : t.category?.name)}</p>
                    <p className="flex items-center gap-1.5 text-xs text-muted">
                      <span className="truncate">{t.project.name} · {t.user.name} · {shortDate(t.entryDate)}</span>
                      <AttachmentCount count={t.attachmentCount} className="shrink-0" />
                    </p>
                  </div>
                  <Money paise={t.amountPaise} type={t.type} className="text-sm font-semibold" />
                </Link>
              ))}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Kpi({ label, value, note, strong }: { label: string; value: React.ReactNode; note: string; strong?: boolean }) {
  return (
    <Card className={cx("flex min-w-0 flex-col gap-1 p-4 lg:p-5", strong && "border-2 border-brand")}>
      <span className="text-xs text-muted">{label}</span>
      <span className="text-xl font-bold lg:text-2xl">{value}</span>
      <span className="text-xs text-muted">{note}</span>
    </Card>
  );
}

function Bar({ label, value, pct }: { label: string; value: string; pct: number }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between gap-2 text-xs"><span className="truncate">{label}</span><span className="num">{value}</span></div>
      <div className="h-2.5 rounded-full bg-soft"><div className="h-2.5 rounded-full bg-brand" style={{ width: `${Math.max(pct, 2)}%` }} /></div>
    </div>
  );
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return <span className="flex items-center gap-1 text-[11px] text-muted"><i className={cx("size-2.5 rounded-sm", swatch)} />{label}</span>;
}
