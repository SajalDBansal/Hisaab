import { z } from "zod";
import {
  Id,
  IsoDate,
  Paise,
  PositivePaise,
  Quantity,
  requiredText,
} from "./common";

export const InventoryAdjustment = z.object({
  kind: z.enum(["count", "damage", "landed-cost", "reversal"]),
  itemId: Id,
  lotId: z.string().min(1).max(160),
  quantity: Quantity,
  value: Paise,
  reason: requiredText("Enter a reason.", 300),
  reversesId: Id.optional(),
  // The godown counted or damaged (doc 37, T32); missing = main.
  godownId: Id.optional(),
});

export const InventoryAdjustmentInput = z
  .object({
    kind: z.enum(["count", "damage", "landed-cost"]),
    itemId: Id,
    lotId: z.string().min(1).max(160),
    date: IsoDate,
    expectedQty: Quantity.min(0),
    expectedValue: Paise.nonnegative(),
    quantity: Quantity.min(0).optional(),
    amount: PositivePaise.optional(),
    offsetAccount: z.string().max(200).optional(),
    reason: requiredText("Enter a reason.", 300),
    // Counts and damage of one godown's stock (doc 37, T32); missing = main.
    godownId: Id.optional(),
  })
  .superRefine((input, ctx) => {
    const field = input.kind === "landed-cost" ? "amount" : "quantity";
    if (input[field] === undefined)
      ctx.addIssue({
        code: "custom",
        path: [field],
        message: "Enter the adjustment amount or quantity.",
      });
    if (input.kind === "landed-cost" && !input.offsetAccount)
      ctx.addIssue({
        code: "custom",
        path: ["offsetAccount"],
        message: "Select the cost source account.",
      });
  });
export type InventoryAdjustmentInput = z.infer<typeof InventoryAdjustmentInput>;
export const InventoryReversalInput = z.object({
  date: IsoDate,
  reason: requiredText("Enter a reason.", 300),
});

// ---------------------------------------------------------------------------
// Godowns and stock transfers (doc 37, T32)
// ---------------------------------------------------------------------------

/** A place stock is kept; the main godown is built in and never listed. */
export const Godown = z.object({
  id: Id,
  name: z.string(),
  address: z.string().optional(),
  active: z.boolean(),
  version: z.number().int(),
});
export const GodownInput = z.object({
  name: requiredText("Name the godown.", 60),
  address: z.string().max(300).optional(),
  active: z.boolean(),
});
/** One item in one godown; `godownId` is "main" for the main godown. */
export const GodownStockRow = z.object({
  godownId: z.string(),
  godownName: z.string(),
  itemId: Id,
  itemName: z.string(),
  unit: z.string(),
  group: z.string(),
  qty: z.number(),
  // At FIFO cost; 0 for roles that can't see costs.
  value: z.number().int(),
  minimum: z.number().optional(),
  low: z.boolean(),
});
export const GodownStockQuery = z.object({ date: IsoDate.optional() });
export const StockTransferLine = z.object({
  itemId: Id,
  lotId: z.string().min(1).max(160),
  qty: Quantity.positive(),
});
/** Lots moved between godowns at cost: a journal entry with no postings. */
export const StockTransfer = z.object({
  fromGodownId: Id.optional(),
  toGodownId: Id.optional(),
  lines: z.array(StockTransferLine).min(1),
  reason: z.string().max(300).optional(),
});
/** Godown ids: a uuid, or missing / "main" for the main godown. */
const GodownRef = z.union([Id, z.literal("main")]).optional();
export const StockTransferInput = z.object({
  date: IsoDate,
  fromGodownId: GodownRef,
  toGodownId: GodownRef,
  lines: z
    .array(
      z.object({
        itemId: Id,
        qty: Quantity.positive("Enter how many to move."),
        lotId: z.string().min(1).max(160).optional(),
      }),
    )
    .min(1, "Add at least one item to move.")
    .max(200),
  reason: z.string().max(300).optional(),
});
export const StockTransferRow = z.object({
  voucherId: Id,
  number: z.string(),
  date: IsoDate,
  from: z.string(),
  to: z.string(),
  summary: z.string(),
  reason: z.string().optional(),
});
export type Godown = z.infer<typeof Godown>;
export type GodownInput = z.infer<typeof GodownInput>;
export type GodownStockRow = z.infer<typeof GodownStockRow>;
export type StockTransferInput = z.infer<typeof StockTransferInput>;
export type StockTransferRow = z.infer<typeof StockTransferRow>;
