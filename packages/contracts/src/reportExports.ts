import { REPORT_IDS, REPORTS } from "@repo/core";
import { z } from "zod";
import { Id, IsoDate, IsoDateTime } from "./common";

export const ReportRequest = z
  .object({
    tax: z.enum(["all", "gst", "nongst"]).optional(),
    report: z.enum(REPORT_IDS),
    from: IsoDate,
    to: IsoDate,
    accountKey: z.string().min(1).max(250).optional(),
    partyId: Id.optional(),
    includeNarration: z.boolean().default(true),
    includeZeroBalances: z.boolean().default(false),
    /** Interest calculator only: yearly rate in percent. */
    interestRate: z.number().min(0).max(60).optional(),
    /** Expiring items only: days ahead to include. */
    expiryDays: z.number().int().min(0).max(365).optional(),
    /** Stock summary and by-item reports: variants on their parent's row (doc 37, T35). */
    groupByParent: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.from > value.to)
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "End date must be on or after start date.",
      });
    if (value.accountKey && !REPORTS[value.report].accounts)
      ctx.addIssue({
        code: "custom",
        path: ["accountKey"],
        message: "This report has no account filter.",
      });
    if (value.partyId && !REPORTS[value.report].parties)
      ctx.addIssue({
        code: "custom",
        path: ["partyId"],
        message: "This report has no party filter.",
      });
  });

export const ReportDocument = z.object({
  title: z.string(),
  firmName: z.string(),
  address: z.string(),
  gstin: z.string(),
  period: z.string(),
  generatedAt: IsoDateTime,
  fileName: z.string(),
  notes: z.array(z.string()),
  sections: z.array(
    z.object({
      title: z.string(),
      columns: z.array(
        z.object({
          label: z.string(),
          kind: z.enum(["text", "money", "number"]),
        }),
      ),
      rows: z.array(
        z.object({
          cells: z.array(z.union([z.string(), z.number()])),
          total: z.boolean().optional(),
        }),
      ),
    }),
  ),
});
export type ReportRequest = z.infer<typeof ReportRequest>;
export type ReportDocument = z.infer<typeof ReportDocument>;

/** Tally export (doc 37, T66): the period and what to include. */
export const TallyExportQuery = z
  .object({
    from: IsoDate,
    to: IsoDate,
    part: z.enum(["masters", "vouchers", "both"]).default("both"),
  })
  .refine((q) => q.from <= q.to, {
    message: "The period ends before it starts.",
    path: ["to"],
  });
export const TallyExport = z.object({
  fileName: z.string(),
  xml: z.string(),
  masters: z.number().int(),
  vouchers: z.number().int(),
  warnings: z.array(z.string()),
});
export type TallyExportQuery = z.infer<typeof TallyExportQuery>;
export type TallyExport = z.infer<typeof TallyExport>;
