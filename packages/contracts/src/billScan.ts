import { z } from "zod";
import type { BillScanReview as CoreReview, RawBillScan } from "@repo/core";
import { IsoDate } from "./common";

/**
 * AI bill scanning (doc 37, T69). The model's answer is untrusted: it must
 * match this shape exactly or the scan is refused (nothing is guessed).
 */
const text = (max: number) => z.string().max(max);
const amount = z.number().finite().min(-1e10).max(1e10);
export const RawBillScanSchema = z.object({
  isBill: z.boolean(),
  supplierName: text(200).nullable(),
  supplierGstin: text(30).nullable(),
  invoiceNumber: text(80).nullable(),
  invoiceDate: text(20).nullable(),
  placeOfSupply: text(80).nullable(),
  lines: z
    .array(
      z.object({
        description: text(300),
        code: text(80).nullable(),
        hsn: text(20).nullable(),
        qty: z.number().finite().min(0).max(1e9),
        unit: text(30).nullable(),
        rate: amount,
        discountPercent: z.number().finite().min(0).max(100).nullable(),
        discountAmount: amount.nullable(),
        gstRate: z.number().finite().min(0).max(100).nullable(),
        amount: amount.nullable(),
        unsure: z.boolean(),
      }),
    )
    .max(200),
  charges: z
    .array(
      z.object({
        name: text(100),
        amount,
        gstRate: z.number().finite().min(0).max(100).nullable(),
      }),
    )
    .max(20),
  taxable: amount.nullable(),
  totalTax: amount.nullable(),
  total: amount.nullable(),
  unsure: z.array(text(40)).max(20),
}) satisfies z.ZodType<RawBillScan>;

export const BillScanContentType = z.enum([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);
/** Largest file the server sends on (the Claude API takes images up to 5 MB). */
export const BILL_SCAN_MAX_BYTES = 3_500_000;

export const BillScanInput = z.object({
  contentType: BillScanContentType,
  /** The file, base64 encoded; checked again against its real bytes on the server. */
  data: z
    .string()
    .min(8)
    .max(Math.ceil(BILL_SCAN_MAX_BYTES / 3) * 4 + 8, "The file is too large.")
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, "The file couldn't be read."),
});

const GstRate = z.literal([0, 5, 18, 40]);
export const BillScanReview = z.object({
  isBill: z.boolean(),
  supplier: z.object({
    name: z.string(),
    gstin: z.string(),
    stateCode: z.string().optional(),
    partyId: z.string().optional(),
    matchedBy: z.enum(["gstin", "name"]).optional(),
  }),
  date: IsoDate.optional(),
  supplierInvoiceNo: z.string().optional(),
  placeOfSupply: z.string().optional(),
  interState: z.boolean(),
  lines: z.array(
    z.object({
      description: z.string(),
      code: z.string().optional(),
      hsn: z.string().optional(),
      unit: z.string().optional(),
      qty: z.number(),
      rate: z.number().int(),
      discountPercent: z.number().optional(),
      discountAmount: z.number().int().optional(),
      gstRate: GstRate.optional(),
      itemId: z.string().optional(),
      matchedBy: z.enum(["code", "name", "hsn"]).optional(),
      suggestions: z.array(z.string()),
    }),
  ),
  charges: z.array(
    z.object({ name: z.string(), amount: z.number().int(), gstRate: GstRate }),
  ),
  totals: z.object({
    printed: z.number().int().nullable(),
    computed: z.number().int(),
    taxable: z.number().int(),
    tax: z.number().int(),
  }),
  warnings: z.array(z.object({ field: z.string(), message: z.string() })),
}) satisfies z.ZodType<CoreReview>;

export const BillScanUsage = z.object({
  usedToday: z.number().int(),
  limitPerDay: z.number().int(),
});

export const BillScanResult = z.object({
  review: BillScanReview,
  /** The same file was scanned before: its answer is reused and not billed again. */
  replay: z.boolean(),
  /** The built-in sample (demo mode), not a real scan. */
  sample: z.boolean(),
  usage: BillScanUsage,
});

/** Can this firm scan, and what has it used (cost visibility)? */
export const BillScanStatus = BillScanUsage.extend({
  featureOn: z.boolean(),
  /** The server has an Anthropic API key. */
  configured: z.boolean(),
  /** Demo books: scans answer with the built-in sample bill. */
  sample: z.boolean().optional(),
  model: z.string(),
  month: z.object({
    scans: z.number().int(),
    inputTokens: z.number().int(),
    outputTokens: z.number().int(),
  }),
});

export type BillScanInput = z.infer<typeof BillScanInput>;
export type BillScanResult = z.infer<typeof BillScanResult>;
export type BillScanStatus = z.infer<typeof BillScanStatus>;
export type BillScanContentType = z.infer<typeof BillScanContentType>;
