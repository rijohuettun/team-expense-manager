/** Local calendar helpers. Dates travel as YYYY-MM-DD strings. */

const pad = (n: number) => String(n).padStart(2, "0");

export function todayISO(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function currentMonth(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

/** "2026-11" -> { from: "2026-11-01", to: "2026-11-30" } */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(y, m, 0).getDate();
  return { from: `${month}-01`, to: `${month}-${pad(last)}` };
}

export function monthLabel(month: string, style: "long" | "short" = "long"): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: style, year: style === "long" ? "numeric" : undefined });
}

/** The last `n` months, newest first. */
export function recentMonths(n = 12, d = new Date()): string[] {
  return Array.from({ length: n }, (_, i) => currentMonth(new Date(d.getFullYear(), d.getMonth() - i, 1)));
}

export function dateLabel(iso: string): string {
  const [y, m, day] = iso.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, day).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function shortDate(iso: string): string {
  const [y, m, day] = iso.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, day).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}
