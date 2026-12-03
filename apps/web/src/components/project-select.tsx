"use client";

import type { ProjectDTO } from "@tem/shared";
import { Select } from "./ui";

/** Project filter: "" means all active projects. Closed projects are listed after active ones. */
export function ProjectSelect({ id, value, onChange, projects, allLabel = "All active projects", label }: {
  id?: string;
  /** Accessible name when there is no visible <label for>. */
  label?: string;
  value: string;
  onChange: (v: string) => void;
  projects: ProjectDTO[];
  allLabel?: string;
}) {
  const active = projects.filter((p) => p.status === "active");
  const closed = projects.filter((p) => p.status === "closed");
  return (
    <Select id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{allLabel}</option>
      {active.length > 0 && (
        <optgroup label="Active">
          {active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </optgroup>
      )}
      {closed.length > 0 && (
        <optgroup label="Closed">
          {closed.map((p) => <option key={p.id} value={p.id}>{p.name} (closed)</option>)}
        </optgroup>
      )}
    </Select>
  );
}
