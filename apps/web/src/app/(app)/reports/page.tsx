"use client";

import { Suspense, useState } from "react";
import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { reportQuerySchema, type ReportKind, type ReportPeriod } from "@tem/shared";
import { withQuery } from "@/lib/api";
import { currentMonth, dateLabel, monthLabel, recentMonths, todayISO } from "@/lib/dates";
import { useMe, useProjects, useUsers } from "@/lib/hooks";
import { useUrlState } from "@/lib/url-state";
import { Alert, Button, Card, Field, Input, PageHeader, Segmented, Select, Spinner, cx } from "@/components/ui";
import { ProjectSelect } from "@/components/project-select";

export default function ReportsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Reports />
    </Suspense>
  );
}

const KINDS: { value: ReportKind; label: string; help: string }[] = [
  { value: "individual", label: "Individual", help: "One person's entries, with their spend per category" },
  { value: "team", label: "Team", help: "Everyone's entries, with a subtotal per person and received vs spent" },
  { value: "category", label: "Category-wise", help: "Spend per category, for everyone or one person" },
];

const PERIODS: { value: ReportPeriod; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "month", label: "Month" },
  { value: "project", label: "Whole project" },
  { value: "range", label: "Date range" },
];

function Reports() {
  const me = useMe();
  const { get, set } = useUrlState();
  const projects = useProjects("all");
  const users = useUsers();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const projectId = get("project");
  const kind = (get("kind") || "team") as ReportKind;
  const period = (get("period") || "month") as ReportPeriod;
  const format = (get("format") || "xlsx") as "xlsx" | "pdf";
  // An individual report starts on the signed-in person.
  const userId = get("user") || (kind === "individual" ? (me.data?.id ?? "") : "");
  const project = projects.data?.find((p) => p.id === projectId);

  const query = {
    format,
    kind,
    projectId: projectId || undefined,
    userId: kind === "team" ? undefined : userId || undefined,
    period,
    date: period === "day" ? get("date") || todayISO() : undefined,
    month: period === "month" ? get("month") || currentMonth() : undefined,
    from: period === "range" ? get("from") || undefined : undefined,
    to: period === "range" ? get("to") || undefined : undefined,
  };
  const checked = reportQuerySchema.safeParse(query);
  const problems = checked.success ? {} : Object.fromEntries(checked.error.issues.map((i) => [String(i.path[0]), i.message]));

  const choose = (patch: Record<string, string | undefined>) => {
    setError("");
    set(patch);
  };

  async function download() {
    if (!checked.success) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api${withQuery("/reports", query)}`, { credentials: "same-origin" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.message ?? "The report couldn't be built. Try again");
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `report.${format}`;
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The report couldn't be built. Try again");
    } finally {
      setBusy(false);
    }
  }

  const people = users.data?.items ?? [];
  const person = people.find((u) => u.id === userId);
  const periodText =
    period === "day" ? dateLabel(query.date!)
    : period === "month" ? monthLabel(query.month!)
    : period === "project" ? "whole project"
    : query.from && query.to ? `${dateLabel(query.from)} – ${dateLabel(query.to)}` : "date range";
  const summary = [
    KINDS.find((k) => k.value === kind)!.label + " report",
    project?.name ?? "All projects",
    kind !== "team" && person ? person.name : null,
    periodText,
  ].filter(Boolean).join(" · ");

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <PageHeader title="Reports" subtitle="Download Excel or PDF statements by project, person or category" />

      <Card className="flex flex-col gap-6 p-5 sm:p-6">
        <Step n={1} title="Project">
          <ProjectSelect
            label="Project"
            value={projectId}
            onChange={(v) => choose({ project: v, period: !v && period === "project" ? "month" : get("period") || undefined })}
            projects={projects.data ?? []}
            allLabel="All projects"
          />
          {problems.projectId ? <p className="text-xs text-danger">{problems.projectId}</p> : <p className="text-xs text-muted">One project, or all projects for a company-wide report.</p>}
        </Step>

        <Step n={2} title="Report type">
          <Segmented label="Report type" value={kind} onChange={(v) => choose({ kind: v, user: undefined })} options={KINDS} />
          <p className="text-xs text-muted">{KINDS.find((k) => k.value === kind)!.help}</p>
        </Step>

        {kind !== "team" && (
          <Step n={3} title="Person">
            <Select aria-label="Person" value={userId} onChange={(e) => choose({ user: e.target.value || undefined })}>
              {kind === "category" ? <option value="">Everyone</option> : <option value="" disabled>Choose a person</option>}
              {people.map((u) => <option key={u.id} value={u.id}>{u.name}{u.isActive ? "" : " (switched off)"}</option>)}
            </Select>
            {problems.userId && <p className="text-xs text-danger">{problems.userId}</p>}
          </Step>
        )}

        <Step n={kind === "team" ? 3 : 4} title="Period">
          <Segmented
            label="Period"
            value={period}
            onChange={(v) => choose({ period: v })}
            options={PERIODS.filter((p) => p.value !== "project" || projectId)}
          />
          {period === "day" && (
            <Field label="Day" error={problems.date}>
              {(id) => <Input id={id} type="date" value={query.date} max={todayISO()} onChange={(e) => choose({ date: e.target.value })} />}
            </Field>
          )}
          {period === "month" && (
            <Field label="Month" error={problems.month}>
              {(id) => (
                <Select id={id} value={query.month} onChange={(e) => choose({ month: e.target.value })}>
                  {recentMonths(24).map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
                </Select>
              )}
            </Field>
          )}
          {period === "project" && project && (
            <p className="text-xs text-muted">
              From the project&apos;s start, {dateLabel(project.startDate)}, to {project.status === "closed" ? "the day it was closed" : "today"}.
            </p>
          )}
          {period === "range" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="From" error={problems.from}>
                {(id) => <Input id={id} type="date" value={query.from ?? ""} onChange={(e) => choose({ from: e.target.value })} />}
              </Field>
              <Field label="To" error={problems.to}>
                {(id) => <Input id={id} type="date" value={query.to ?? ""} min={query.from} onChange={(e) => choose({ to: e.target.value })} />}
              </Field>
            </div>
          )}
        </Step>

        <Step n={kind === "team" ? 4 : 5} title="Format">
          <div role="radiogroup" aria-label="Format" className="grid grid-cols-2 gap-3">
            <FormatOption icon={FileSpreadsheet} label="Excel (.xlsx)" help="Summary, client payments and every line" selected={format === "xlsx"} onSelect={() => choose({ format: "xlsx" })} />
            <FormatOption icon={FileText} label="PDF" help="To print or send to the client" selected={format === "pdf"} onSelect={() => choose({ format: "pdf" })} />
          </div>
        </Step>

        {error && <Alert>{error}</Alert>}
        <div className="flex flex-col gap-2 border-t border-line/60 pt-5">
          <p className="text-sm text-muted">{summary}</p>
          <Button onClick={download} loading={busy} disabled={!checked.success} className="min-h-12 text-base">
            {!busy && <Download className="size-4" aria-hidden />} Download {format === "xlsx" ? "Excel" : "PDF"}
          </Button>
        </div>
      </Card>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="pb-2 text-sm font-semibold">
        <span className="mr-2 inline-grid size-6 place-items-center rounded-full bg-brand text-xs text-white" aria-hidden>{n}</span>
        {title}
      </legend>
      {children}
    </fieldset>
  );
}

function FormatOption({ icon: Icon, label, help, selected, onSelect }: { icon: typeof FileText; label: string; help: string; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cx(
        "flex min-h-16 items-start gap-3 rounded-xl border p-3 text-left transition-colors",
        selected ? "border-brand bg-brand-soft ring-1 ring-brand" : "border-line hover:bg-brand-soft",
      )}
    >
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-semibold">{label}</span>
        <span className="text-xs text-muted">{help}</span>
      </span>
    </button>
  );
}
