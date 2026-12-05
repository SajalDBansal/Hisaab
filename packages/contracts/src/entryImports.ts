import { z } from "zod";
import { Id, IsoDateTime } from "./common";

/** Bulk entries and transaction import (doc 37, T44/T68). */
export const EntryImportKind = z.enum([
  "sale",
  "purchase",
  "receipt",
  "payment",
  "expense",
  "journal",
]);
export type EntryImportKind = z.infer<typeof EntryImportKind>;

export const MAX_ENTRY_IMPORT_ROWS = 500;

const Cell = z
  .string()
  .max(500, "Keep each cell to 500 characters or fewer.")
  // eslint-disable-next-line no-control-regex -- cells are text, never binary.
  .refine((c) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(c), {
    message: "A cell has control characters.",
  });

/**
 * A sheet read in the app (CSV, Excel or the grid): the header row, then up to
 * 500 rows of text cells. The server reads names and amounts itself.
 */
export const EntryImportInput = z
  .object({
    kind: EntryImportKind,
    source: z.enum(["file", "grid"]),
    fileName: z.string().trim().min(1).max(120),
    rows: z
      .array(z.array(Cell).max(30))
      .min(2, "The sheet needs a header and at least one row.")
      .max(MAX_ENTRY_IMPORT_ROWS + 1, "Import at most 500 rows at once."),
  })
  .strict();
export type EntryImportInput = z.infer<typeof EntryImportInput>;

export const EntryImportRowStatus = z.enum(["created", "skipped", "failed"]);

/** One entry of a batch: the rows it came from and what happened. */
export const EntryImportRow = z.object({
  key: z.string(),
  rows: z.array(z.number().int().min(1)),
  /** This run: created now, skipped (made by an earlier upload), or failed. */
  status: EntryImportRowStatus,
  label: z.string(),
  voucherId: Id.nullable(),
  voucherNumber: z.string().nullable(),
  field: z.string().nullable(),
  message: z.string().nullable(),
});
export type EntryImportRow = z.infer<typeof EntryImportRow>;

export const EntryImportSummary = z.object({
  id: Id,
  kind: EntryImportKind,
  source: z.enum(["file", "grid"]),
  fileName: z.string(),
  rowCount: z.number().int(),
  createdCount: z.number().int(),
  failedCount: z.number().int(),
  createdAt: IsoDateTime,
  createdByName: z.string(),
});
export type EntryImportSummary = z.infer<typeof EntryImportSummary>;

export const EntryImportBatch = EntryImportSummary.extend({
  /** This run only: entries already made by an earlier upload of the same file. */
  skippedCount: z.number().int(),
  rows: z.array(EntryImportRow),
});
export type EntryImportBatch = z.infer<typeof EntryImportBatch>;
