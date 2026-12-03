import type { FastifyInstance } from "fastify";
import { reportQuerySchema } from "@tem/shared";
import { APP_TIME_ZONE } from "../lib/dates.js";
import { HttpError } from "../lib/errors.js";
import { buildReportData } from "../lib/reports/data.js";
import { buildPdf, PDF_MAX_ENTRIES } from "../lib/reports/pdf.js";
import { buildXlsx } from "../lib/reports/xlsx.js";


const MIME = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
} as const;

/**
 * Report downloads. Every signed-in person can download any report, the same way they can already
 * see every entry in the list (the wireframes put Reports in the member's bottom bar).
 */
export async function reportRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const q = reportQuerySchema.parse(req.query);
    const data = await buildReportData(app.db, q, { company: app.env.COMPANY_NAME, timeZone: APP_TIME_ZONE });

    let body: Buffer;
    if (q.format === "pdf") {
      if (data.entries.length > PDF_MAX_ENTRIES) {
        throw new HttpError(
          422,
          "report_too_long",
          `This period has ${data.entries.length.toLocaleString("en-IN")} entries. Download it as Excel, or pick a shorter period for a PDF`,
        );
      }
      body = await buildPdf(data, q.kind);
    } else {
      body = await buildXlsx(data, q.kind, app.env.APP_URL);
    }

    const fileName = `${data.fileBase}.${q.format}`;
    return reply
      .header("content-type", MIME[q.format])
      .header("content-disposition", `attachment; filename="${fileName}"`)
      .header("cache-control", "private, no-store")
      .send(body);
  });
}
