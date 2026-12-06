import { z } from "zod";
import { chequeLayoutProblems } from "@repo/core";
import { Id, Paise, requiredText } from "./common";

const Mm = z.number().min(0).max(250);
const Point = z.object({ x: Mm, y: Mm });

/** Where each field prints on a bank's cheque leaf, in mm (doc 37, T46). */
export const ChequeLayout = z
  .strictObject({
    width: Mm,
    height: Mm,
    date: z.strictObject({ ...Point.shape, gap: Mm }),
    payee: z.strictObject({ ...Point.shape, width: Mm }),
    words: z.strictObject({ ...Point.shape, width: Mm }),
    words2: z.strictObject({ ...Point.shape, width: Mm }),
    figures: z.strictObject(Point.shape),
    acPayee: z.strictObject({ ...Point.shape, show: z.boolean() }),
    signature: z.strictObject({ ...Point.shape, show: z.boolean() }),
    fontSize: z.number().min(6).max(20),
  })
  .superRefine((layout, ctx) => {
    for (const message of chequeLayoutProblems(layout))
      ctx.addIssue({ code: "custom", message });
  });
export type ChequeLayout = z.infer<typeof ChequeLayout>;

/** Save a bank account's cheque layout; null goes back to the standard leaf. */
export const ChequeLayoutInput = z.strictObject({
  layout: ChequeLayout.nullable(),
});
export type ChequeLayoutInput = z.infer<typeof ChequeLayoutInput>;

export const LedgerKind = z.enum(["cash", "bank"]);

/** A cash or bank account. */
export const LedgerInput = z.object({
  name: requiredText("Enter the account name."),
  kind: LedgerKind,
  shortName: requiredText("Enter a short name, like HDFC ··4521.", 30),
  openingBalance: Paise,
});

export const Ledger = LedgerInput.extend({
  id: Id,
  chequeLayout: ChequeLayout.nullable()
    .transform((value) => value ?? undefined)
    .optional(),
  openingGstBalance: Paise.nullable()
    .transform((value) => value ?? undefined)
    .optional(),
});

export type LedgerInput = z.infer<typeof LedgerInput>;
export type Ledger = z.infer<typeof Ledger>;

/** A cash or bank account with its balance worked out from the books. */
export const LedgerRow = Ledger.extend({
  version: z.number().int(),
  balance: Paise,
});

export const LedgerListParams = z.object({ kind: LedgerKind.optional() });

export type LedgerRow = z.infer<typeof LedgerRow>;
