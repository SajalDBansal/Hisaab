import { z } from "zod";
import { Id, IsoDate, IsoDateTime, Paise } from "./common";

// Bank statement import and matching (doc 37, T45).

export const MAX_STATEMENT_LINES = 2000;

export const StatementLineInput = z
  .object({
    lineNo: z.number().int().min(1),
    date: IsoDate,
    narration: z.string().max(300),
    reference: z.string().max(60),
    debit: Paise.min(0),
    credit: Paise.min(0),
    balance: Paise.nullable(),
  })
  .refine((l) => l.debit > 0 !== l.credit > 0, {
    message: "Each line is either a withdrawal or a deposit.",
  });
export type StatementLineInput = z.infer<typeof StatementLineInput>;

export const StatementUploadInput = z
  .object({
    ledgerId: Id,
    fileName: z.string().trim().min(1).max(120),
    lines: z
      .array(StatementLineInput)
      .min(1, "No lines with a date and an amount were found.")
      .max(MAX_STATEMENT_LINES, "Upload at most 2000 lines at once."),
  })
  .strict();
export type StatementUploadInput = z.infer<typeof StatementUploadInput>;

export const BankStatementSummary = z.object({
  id: Id,
  ledgerId: Id,
  fileName: z.string(),
  fromDate: IsoDate,
  toDate: IsoDate,
  lineCount: z.number().int(),
  /** Lines new to this account (the rest were in an earlier statement). */
  addedCount: z.number().int(),
  matchedCount: z.number().int(),
  openCount: z.number().int(),
  createdAt: IsoDateTime,
  createdByName: z.string(),
});
export type BankStatementSummary = z.infer<typeof BankStatementSummary>;

/** A books entry on the bank account a line could be. */
export const MatchCandidate = z.object({
  voucherId: Id,
  number: z.string(),
  type: z.string(),
  date: IsoDate,
  /** + into the bank, − out of it. */
  amount: Paise,
  reference: z.string().optional(),
  label: z.string(),
  clearedOn: IsoDate.optional(),
});
export type MatchCandidate = z.infer<typeof MatchCandidate>;

export const StatementLineStatus = z.enum(["open", "matched", "ignored"]);

export const BankStatementLine = z.object({
  id: Id,
  lineNo: z.number().int(),
  date: IsoDate,
  narration: z.string(),
  reference: z.string(),
  debit: Paise,
  credit: Paise,
  balance: Paise.nullable(),
  status: StatementLineStatus,
  voucherId: Id.nullable(),
  /** The matched entry, or for an open line the suggested one. */
  match: MatchCandidate.nullable(),
  suggested: z.boolean(),
  version: z.number().int(),
});
export type BankStatementLine = z.infer<typeof BankStatementLine>;

export const BankStatementView = z.object({
  statement: BankStatementSummary,
  lines: z.array(BankStatementLine),
  /** Entries on the account not yet ticked off, for a manual match. */
  open: z.array(MatchCandidate),
  windowDays: z.number().int(),
});
export type BankStatementView = z.infer<typeof BankStatementView>;

export const StatementLineAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("match"), voucherId: Id }).strict(),
  z.object({ action: z.literal("unmatch") }).strict(),
  z.object({ action: z.literal("ignore") }).strict(),
  z.object({ action: z.literal("reopen") }).strict(),
]);
export type StatementLineAction = z.infer<typeof StatementLineAction>;

/** Confirm many suggested matches at once (the lines' ids and versions as shown). */
export const StatementConfirmInput = z
  .object({
    lines: z
      .array(z.object({ id: Id, version: z.number().int(), voucherId: Id }))
      .min(1)
      .max(MAX_STATEMENT_LINES),
  })
  .strict();
export type StatementConfirmInput = z.infer<typeof StatementConfirmInput>;

export const StatementUploadResult = z.object({
  statement: BankStatementSummary,
  /** Lines already in an earlier statement of this account. */
  duplicates: z.number().int(),
  /** The same file was uploaded before; nothing new was stored. */
  alreadyUploaded: z.boolean(),
});
export type StatementUploadResult = z.infer<typeof StatementUploadResult>;

export const StatementConfirmResult = z.object({
  confirmed: z.number().int(),
  /** Why some suggestions were not confirmed (changed since, already ticked). */
  problems: z.array(z.string()),
  view: BankStatementView,
});
export type StatementConfirmResult = z.infer<typeof StatementConfirmResult>;

export const StatementListQuery = z.object({ ledgerId: Id.optional() });
