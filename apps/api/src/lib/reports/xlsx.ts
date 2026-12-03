import ExcelJS from "exceljs";
import type { ReportKind } from "@tem/shared";
import type { ReportData, ReportEntry } from "./data.js";

/**
 * Money stays in integer paise until this point. Excel needs numbers in rupees so people can sum and
 * filter, so the conversion to a decimal happens here, at the edge, and nowhere else.
 */
const rupees = (paise: number) => paise / 100;

/** Indian digit grouping (1,23,45,678.00) for positive amounts. */
const INR = '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00';

/** Fixed-grouping format for one value that may be negative (conditional formats drop the sign). */
function inrFor(paise: number): string {
  const abs = Math.abs(paise) / 100;
  if (abs >= 10_000_000) return "##\\,##\\,##\\,##0.00";
  if (abs >= 100_000) return "##\\,##\\,##0.00";
  return "#,##0.00";
}

/** A4, landscape, as wide as one page, header row repeated: a sheet prints the way people expect. */
const PRINT: Partial<ExcelJS.PageSetup> = {
  paperSize: 9,
  orientation: "landscape",
  fitToPage: true,
  fitToWidth: 1,
  fitToHeight: 0,
  printTitlesRow: "1:1",
  margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
};

const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE7ECF3" } };
const TOTAL_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };

function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true };
  row.eachCell((c) => {
    c.fill = HEADER_FILL;
    c.border = { bottom: { style: "thin", color: { argb: "FF9CA3AF" } } };
    c.alignment = { vertical: "middle" };
  });
}

function styleTotal(row: ExcelJS.Row) {
  row.font = { bold: true };
  row.eachCell((c) => {
    c.fill = TOTAL_FILL;
    c.border = { top: { style: "thin", color: { argb: "FF9CA3AF" } } };
  });
}

function dateCell(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

const sectionsFor = (kind: ReportKind) => ({
  byPerson: kind === "team",
  byCategory: true,
});

export async function buildXlsx(data: ReportData, kind: ReportKind, appUrl?: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = data.company;
  wb.created = new Date();
  wb.title = `${data.title} · ${data.projectLabel}`;

  // ---- Summary --------------------------------------------------------------------------------
  const s = wb.addWorksheet("Summary", { views: [{ showGridLines: false }], pageSetup: { ...PRINT, orientation: "portrait", printTitlesRow: undefined } });
  s.columns = [{ width: 34 }, { width: 14 }, { width: 18 }];
  s.addRow([data.company]).font = { bold: true, size: 14 };
  s.addRow([data.title]).font = { bold: true, size: 12 };
  s.addRow([`Project: ${data.projectLabel}`]);
  s.addRow([`Period: ${data.periodLabel}`]);
  s.addRow([`Generated: ${data.generatedLabel}`]).font = { color: { argb: "FF6B7280" } };
  s.addRow([]);

  styleHeader(s.addRow(["Summary", "Count", "Amount (₹)"]));
  const t = data.totals;
  const sumRows: [string, number, number][] = [
    ["Received from client", t.creditCount, t.receivedPaise],
    ["Spent", t.debitCount, t.spentPaise],
  ];
  for (const [label, n, paise] of sumRows) {
    const r = s.addRow([label, n, rupees(paise)]);
    r.getCell(3).numFmt = INR;
  }
  const net = s.addRow(["Net (received − spent)", null, rupees(t.netPaise)]);
  net.getCell(3).numFmt = inrFor(t.netPaise);
  styleTotal(net);

  const table = (heading: string, rows: { name: string; count: number; spentPaise: number }[], totalLabel: string) => {
    s.addRow([]);
    styleHeader(s.addRow([heading, "Expenses", "Spent (₹)"]));
    for (const r of rows) s.addRow([r.name, r.count, rupees(r.spentPaise)]).getCell(3).numFmt = INR;
    if (rows.length === 0) s.addRow(["No expenses in this period"]).font = { italic: true, color: { argb: "FF6B7280" } };
    const tot = s.addRow([
      totalLabel,
      rows.reduce((a, r) => a + r.count, 0),
      rupees(rows.reduce((a, r) => a + r.spentPaise, 0)),
    ]);
    tot.getCell(3).numFmt = INR;
    styleTotal(tot);
  };
  const sections = sectionsFor(kind);
  if (sections.byPerson) table("Person", data.byPerson, "Team total");
  if (sections.byCategory) table("Category", data.byCategory, "Total");

  // ---- Client payments ------------------------------------------------------------------------
  const showProject = data.allProjects;
  const p = wb.addWorksheet("Client payments", { views: [{ state: "frozen", ySplit: 1 }], pageSetup: PRINT });
  p.columns = [
    { header: "Date", key: "date", width: 12, style: { numFmt: "dd-mmm-yyyy" } },
    ...(showProject ? [{ header: "Project", key: "project", width: 26 }] : []),
    { header: "Recorded by", key: "person", width: 20 },
    { header: "Received from", key: "from", width: 24 },
    { header: "Description", key: "description", width: 40 },
    { header: "Amount (₹)", key: "amount", width: 16, style: { numFmt: INR } },
  ];
  styleHeader(p.getRow(1));
  for (const c of data.credits) {
    p.addRow({ date: dateCell(c.date), project: c.project, person: c.person, from: c.receivedFrom, description: c.description, amount: rupees(c.amountPaise) });
  }
  addSumRow(p, "amount", data.credits.length, data.totals.receivedPaise);

  // ---- Every entry ----------------------------------------------------------------------------
  const e = wb.addWorksheet("Entries", { views: [{ state: "frozen", ySplit: 1 }], pageSetup: PRINT });
  e.columns = [
    { header: "Date", key: "date", width: 12, style: { numFmt: "dd-mmm-yyyy" } },
    ...(showProject ? [{ header: "Project", key: "project", width: 26 }] : []),
    { header: "Person", key: "person", width: 20 },
    { header: "Type", key: "type", width: 12 },
    { header: "Category / from", key: "category", width: 24 },
    { header: "Description", key: "description", width: 40 },
    { header: "Spent (₹)", key: "spent", width: 15, style: { numFmt: INR } },
    { header: "Received (₹)", key: "received", width: 15, style: { numFmt: INR } },
    { header: "Files", key: "files", width: 7 },
    ...(appUrl ? [{ header: "Open in app", key: "link", width: 14 }] : []),
  ];
  styleHeader(e.getRow(1));
  for (const x of data.entries) {
    const row = e.addRow(entryRow(x, appUrl));
    if (appUrl) row.getCell("link").font = { color: { argb: "FF1D4ED8" }, underline: true };
  }
  const first = 2;
  const last = data.entries.length + 1;
  const total = e.addRow({
    date: "Total",
    spent: sumFormula(e, "spent", first, last, data.totals.spentPaise),
    received: sumFormula(e, "received", first, last, data.totals.receivedPaise),
  });
  styleTotal(total);
  if (data.entries.length) e.autoFilter = { from: { row: 1, column: 1 }, to: { row: last, column: e.columnCount } };

  return Buffer.from(await wb.xlsx.writeBuffer());
}

function entryRow(x: ReportEntry, appUrl?: string) {
  return {
    date: dateCell(x.date),
    project: x.project,
    person: x.person,
    type: x.type === "debit" ? "Expense" : "Received",
    category: x.type === "debit" ? x.category : x.receivedFrom,
    description: x.description,
    spent: x.type === "debit" ? rupees(x.amountPaise) : null,
    received: x.type === "credit" ? rupees(x.amountPaise) : null,
    files: x.files || null,
    link: appUrl ? { text: "Open", hyperlink: `${appUrl.replace(/\/$/, "")}/transactions/${x.id}` } : undefined,
  };
}

function colLetter(ws: ExcelJS.Worksheet, key: string): string {
  return ws.getColumn(key).letter;
}

function sumFormula(ws: ExcelJS.Worksheet, key: string, first: number, last: number, paise: number) {
  const col = colLetter(ws, key);
  return last >= first ? { formula: `SUM(${col}${first}:${col}${last})`, result: rupees(paise) } : 0;
}

function addSumRow(ws: ExcelJS.Worksheet, key: string, count: number, paise: number) {
  const row = ws.addRow({ [key]: sumFormula(ws, key, 2, count + 1, paise) });
  row.getCell(1).value = "Total";
  styleTotal(row);
}
