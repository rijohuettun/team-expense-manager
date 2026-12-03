import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pdfmake from "pdfmake";
import { formatRupees, type ReportKind } from "@tem/shared";
import type { ReportData } from "./data.js";
import { longDate } from "./data.js";

/** Rows above this make a PDF too slow to build and too long to read; Excel has no such limit. */
export const PDF_MAX_ENTRIES = 3000;

function fontsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // src/lib/reports -> ../../../assets/fonts ; dist -> ../assets/fonts
  const candidates = [path.resolve(here, "../../../assets/fonts"), path.resolve(here, "../assets/fonts")];
  return process.env.FONTS_DIR ?? candidates.find((p) => existsSync(path.join(p, "Carlito-Regular.ttf"))) ?? candidates[0]!;
}

let ready = false;
function setup() {
  if (ready) return;
  const dir = fontsDir();
  // Fonts are handed over as bytes, so pdfmake never needs to open files or URLs itself.
  const regular = readFileSync(path.join(dir, "Carlito-Regular.ttf"));
  const bold = readFileSync(path.join(dir, "Carlito-Bold.ttf"));
  pdfmake.setFonts({ Carlito: { normal: regular, bold, italics: regular, bolditalics: bold } });
  pdfmake.setUrlAccessPolicy(() => false);
  pdfmake.setLocalAccessPolicy(() => false);
  ready = true;
}

const GREY = "#6B7280";
const LINE = "#D1D5DB";
const money = (paise: number) => formatRupees(paise);
const shortDate = (iso: string) => longDate(iso);

const tableLayout = {
  hLineWidth: (i: number, node: { table: { body: unknown[] } }) => (i === 0 || i === 1 || i === node.table.body.length ? 0.8 : 0.3),
  vLineWidth: () => 0,
  hLineColor: () => LINE,
  paddingTop: () => 3,
  paddingBottom: () => 3,
  fillColor: (i: number) => (i === 0 ? "#E7ECF3" : null),
};

const th = (text: string, alignment: "left" | "right" = "left") => ({ text, bold: true, alignment });
const num = (text: string | number, bold = false) => ({ text: String(text), alignment: "right", bold });

function summaryTable(rows: { name: string; count: number; spentPaise: number }[], heading: string, totalLabel: string) {
  const body: unknown[][] = [[th(heading), th("Expenses", "right"), th("Spent", "right")]];
  for (const r of rows) body.push([r.name, num(r.count), num(money(r.spentPaise))]);
  if (!rows.length) body.push([{ text: "No expenses in this period", italics: true, color: GREY, colSpan: 3 }, "", ""]);
  body.push([
    { text: totalLabel, bold: true },
    num(rows.reduce((a, r) => a + r.count, 0), true),
    num(money(rows.reduce((a, r) => a + r.spentPaise, 0)), true),
  ]);
  return { table: { headerRows: 1, widths: ["*", 60, 90], body }, layout: tableLayout, margin: [0, 0, 0, 14] };
}

export async function buildPdf(data: ReportData, kind: ReportKind): Promise<Buffer> {
  setup();
  const t = data.totals;
  const showProject = data.allProjects;

  const card = (label: string, value: string, color?: string) => ({
    stack: [
      { text: label, color: GREY, fontSize: 9 },
      { text: value, bold: true, fontSize: 14, color },
    ],
    margin: [8, 6, 8, 6],
  });

  const content: unknown[] = [
    { text: data.company, bold: true, fontSize: 16 },
    { text: `${data.title} · ${data.projectLabel}`, fontSize: 12, margin: [0, 2, 0, 0] },
    { text: data.periodLabel, color: GREY, margin: [0, 2, 0, 12] },
    {
      table: {
        widths: ["*", "*", "*"],
        body: [
          [
            card(`Received (${t.creditCount} ${t.creditCount === 1 ? "payment" : "payments"})`, money(t.receivedPaise)),
            card(`Spent (${t.debitCount} ${t.debitCount === 1 ? "entry" : "entries"})`, money(t.spentPaise)),
            card("Net", money(t.netPaise), t.netPaise < 0 ? "#B91C1C" : undefined),
          ],
        ],
      },
      layout: { hLineWidth: () => 0.6, vLineWidth: () => 0.6, hLineColor: () => LINE, vLineColor: () => LINE },
      margin: [0, 0, 0, 16],
    },
  ];

  if (kind === "team") content.push({ text: "By person", bold: true, margin: [0, 0, 0, 4] }, summaryTable(data.byPerson, "Person", "Team total"));
  content.push({ text: "By category", bold: true, margin: [0, 0, 0, 4] }, summaryTable(data.byCategory, "Category", "Total"));

  if (data.credits.length) {
    const body: unknown[][] = [
      [th("Date"), ...(showProject ? [th("Project")] : []), th("Received from"), th("Recorded by"), th("Description"), th("Amount", "right")],
    ];
    for (const c of data.credits) {
      body.push([shortDate(c.date), ...(showProject ? [c.project] : []), c.receivedFrom, c.person, c.description, num(money(c.amountPaise))]);
    }
    content.push(
      { text: "Payments from the client", bold: true, margin: [0, 0, 0, 4] },
      {
        table: { headerRows: 1, dontBreakRows: true, widths: [58, ...(showProject ? [80] : []), 90, 70, "*", 72], body },
        layout: tableLayout,
        margin: [0, 0, 0, 14],
      },
    );
  }

  const body: unknown[][] = [
    [
      th("Date"),
      ...(showProject ? [th("Project")] : []),
      th("Person"),
      th("Category / from"),
      th("Description"),
      th("Spent", "right"),
      th("Received", "right"),
    ],
  ];
  for (const x of data.entries) {
    const debit = x.type === "debit";
    body.push([
      shortDate(x.date),
      ...(showProject ? [x.project] : []),
      x.person,
      debit ? x.category : x.receivedFrom,
      x.files ? `${x.description}  (${x.files} file${x.files === 1 ? "" : "s"})` : x.description,
      num(debit ? money(x.amountPaise) : ""),
      num(debit ? "" : money(x.amountPaise)),
    ]);
  }
  if (!data.entries.length) {
    const span = showProject ? 7 : 6;
    body.push([{ text: "No entries in this period", italics: true, color: GREY, colSpan: span }, ...Array(span - 1).fill("")]);
  }
  body.push([
    { text: "Total", bold: true },
    ...(showProject ? [""] : []),
    "",
    "",
    "",
    num(money(t.spentPaise), true),
    num(money(t.receivedPaise), true),
  ]);
  content.push(
    { text: "All entries", bold: true, margin: [0, 0, 0, 4], pageBreak: data.entries.length > 25 ? "before" : undefined },
    {
      table: {
        headerRows: 1,
        dontBreakRows: true,
        widths: [58, ...(showProject ? [80] : []), 70, 80, "*", 66, 66],
        body,
      },
      layout: tableLayout,
    },
  );

  const doc = {
    pageSize: "A4",
    pageOrientation: showProject ? "landscape" : "portrait",
    pageMargins: [36, 36, 36, 44],
    info: { title: `${data.title} · ${data.projectLabel} · ${data.periodLabel}`, author: data.company, creator: data.company },
    defaultStyle: { font: "Carlito", fontSize: 9, lineHeight: 1.15 },
    content,
    footer: (page: number, pages: number) => ({
      columns: [
        { text: `${data.company} · ${data.title} · Generated ${data.generatedLabel}`, color: GREY, fontSize: 8 },
        { text: `Page ${page} of ${pages}`, alignment: "right", color: GREY, fontSize: 8 },
      ],
      margin: [36, 14, 36, 0],
    }),
  };

  return pdfmake.createPdf(doc).getBuffer();
}
