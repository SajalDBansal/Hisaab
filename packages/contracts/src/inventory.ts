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
  // Serials removed or added (doc 37, T33).
  serials: z.array(z.string().trim().min(1).max(40)).max(1000).optional(),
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
    // Serial-tracked items: the serials removed or added (doc 37, T33).
    serials: z.array(z.string().trim().min(1).max(40)).max(1000).optional(),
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
  serials: z.array(z.string().trim().min(1).max(40)).max(1000).optional(),
});
/** Lots moved between godowns at cost: a journal entry with no postings. */
export const StockTransfer = z.object({
  fromGodownId: Id.optional(),
  toGodownId: Id.optional(),
  // Job work (doc 37, T41): to or from a job worker.
  fromJobWorkerId: Id.optional(),
  toJobWorkerId: Id.optional(),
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
        serials: z.array(z.string().trim().min(1).max(40)).max(1000).optional(),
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

// ---------------------------------------------------------------------------
// Serial / IMEI numbers (doc 37, T33)
// ---------------------------------------------------------------------------

export const SerialQuery = z.object({ search: z.string().max(60).optional() });
export const SerialRow = z.object({
  itemId: Id,
  itemName: z.string(),
  serial: z.string(),
  status: z.enum(["in-stock", "sold", "out", "returned-to-supplier"]),
  godownId: z.string().optional(),
  godownName: z.string().optional(),
  lotId: z.string(),
  history: z.array(
    z.object({
      itemId: Id,
      serial: z.string(),
      voucherId: z.string(),
      number: z.string(),
      date: IsoDate,
      type: z.string(),
      direction: z.enum(["in", "out", "move"]),
      godownId: z.string(),
      godownName: z.string(),
      lotId: z.string(),
    }),
  ),
});
export type SerialRow = z.infer<typeof SerialRow>;

// ---------------------------------------------------------------------------
// Manufacturing: bills of materials and production (doc 37, T40)
// ---------------------------------------------------------------------------

export const BomComponent = z.object({
  itemId: Id,
  qty: Quantity.positive("Enter how many are used."),
  // Extra used up in making, % of qty.
  wastagePct: z.number().min(0).max(100).optional(),
});
export const Bom = z.object({
  id: Id,
  itemId: Id,
  outputQty: z.number(),
  components: z.array(BomComponent),
  note: z.string().optional(),
  active: z.boolean(),
  version: z.number().int(),
});
export const BomInput = z.object({
  itemId: Id,
  outputQty: Quantity.positive("Enter how many the components make."),
  components: z
    .array(BomComponent)
    .min(1, "Add at least one component.")
    .max(100),
  note: z.string().max(300).optional(),
  active: z.boolean(),
});
export const BomCostSheet = z.object({
  bomId: Id,
  itemId: Id,
  itemName: z.string(),
  unit: z.string(),
  outputQty: z.number(),
  lines: z.array(
    z.object({
      itemId: Id,
      itemName: z.string(),
      unit: z.string(),
      qty: z.number(),
      wastagePct: z.number(),
      // Costs are 0 for roles that can't see them.
      unitCost: z.number(),
      stockCost: z.number().int(),
      short: z.boolean(),
    }),
  ),
  stockCost: z.number().int(),
  unitCost: z.number(),
});
export const ProductionComponent = z.object({
  itemId: Id,
  lotId: z.string().min(1).max(160),
  qty: Quantity.positive(),
  stockCost: Paise,
});
/** Components into a finished lot at their FIFO cost: a journal with no postings. */
export const Production = z.object({
  itemId: Id,
  qty: Quantity.positive(),
  stockCost: Paise,
  bookScope: z.enum(["gst", "nongst"]),
  godownId: Id.optional(),
  // Job work (doc 37, T41): components were with this job worker.
  jobWorkerId: Id.optional(),
  bomId: Id.optional(),
  components: z.array(ProductionComponent).min(1),
  note: z.string().max(300).optional(),
});
export const ProductionInput = z.object({
  date: IsoDate,
  itemId: Id,
  qty: Quantity.positive("Enter how many were made."),
  godownId: GodownRef,
  bomId: Id.optional(),
  // Missing = the item's bill of materials.
  components: z
    .array(
      z.object({
        itemId: Id,
        qty: Quantity.positive("Enter how many were used."),
      }),
    )
    .min(1)
    .max(100)
    .optional(),
  bookScope: z.enum(["gst", "nongst"]).optional(),
  note: z.string().max(300).optional(),
});
export const ProductionRow = z.object({
  voucherId: Id,
  number: z.string(),
  date: IsoDate,
  itemId: Id,
  itemName: z.string(),
  unit: z.string(),
  qty: z.number(),
  stockCost: z.number().int(),
  unitCost: z.number(),
  godownName: z.string(),
  summary: z.string(),
  jobWorkerId: Id.optional(),
});
export type Bom = z.infer<typeof Bom>;
export type BomInput = z.infer<typeof BomInput>;
export type ProductionInput = z.infer<typeof ProductionInput>;

// ---------------------------------------------------------------------------
// Job work (doc 37, T41): inventory only, no postings
// ---------------------------------------------------------------------------

export const JobWorkLine = z.object({
  itemId: Id,
  qty: Quantity.positive("Enter a quantity."),
});
const JobWorkLines = z.array(JobWorkLine).max(100);
export const JobWork = z.object({
  kind: z.enum(["order", "send", "receive"]),
  side: z.enum(["out", "in"]),
  partyId: Id,
  orderId: Id.optional(),
  lines: JobWorkLines,
  output: JobWorkLines.optional(),
  dueDate: IsoDate.optional(),
  note: z.string().max(300).optional(),
});
export const JobWorkOrderInput = z.object({
  date: IsoDate,
  side: z.enum(["out", "in"]),
  partyId: Id,
  lines: JobWorkLines.min(1, "Add at least one item."),
  output: JobWorkLines.optional(),
  dueDate: IsoDate.optional(),
  note: z.string().max(300).optional(),
});
export const JobWorkMoveInput = z.object({
  date: IsoDate,
  kind: z.enum(["send", "receive"]),
  side: z.enum(["out", "in"]),
  partyId: Id,
  orderId: Id.optional(),
  godownId: GodownRef,
  lines: z
    .array(
      JobWorkLine.extend({
        serials: z.array(z.string().trim().min(1).max(40)).max(1000).optional(),
      }),
    )
    .max(100)
    .optional(),
  made: z
    .object({
      itemId: Id,
      qty: Quantity.positive("Enter how many were made."),
      components: JobWorkLines.min(1, "List the material used."),
    })
    .optional(),
  output: JobWorkLines.optional(),
  note: z.string().max(300).optional(),
});
const OrderLine = z.object({
  itemId: Id,
  itemName: z.string(),
  unit: z.string(),
  ordered: z.number(),
  done: z.number(),
  pending: z.number(),
});
export const JobWorkOrderRow = z.object({
  voucherId: Id,
  number: z.string(),
  date: IsoDate,
  dueDate: IsoDate.optional(),
  side: z.enum(["out", "in"]),
  partyId: Id,
  partyName: z.string(),
  material: z.array(OrderLine),
  goods: z.array(OrderLine),
  status: z.enum(["open", "done"]),
  overdue: z.boolean(),
  note: z.string().optional(),
});
export const JobWorkStockRow = z.object({
  side: z.enum(["out", "in"]),
  partyId: Id,
  partyName: z.string(),
  itemId: Id,
  itemName: z.string(),
  unit: z.string(),
  qty: z.number(),
  // Out: your stock with the job worker at FIFO cost (0 when costs are hidden).
  stockCost: z.number().int(),
});
