/**
 * AI bill scanning (doc 37, T69): rules for what the model read off a supplier's
 * bill. The model's answer is untrusted input: the server checks its shape with
 * zod first, then this file turns it into a purchase draft for the user to check.
 * Nothing here saves anything; every doubt becomes a warning on the field.
 */
import { calcTax, roundToRupee } from "./accounting/invoice";
import { STATES, stateFromGstin } from "./states";
import type { GstRate, ISODate, Paise } from "./types";
import { gstinProblem } from "./validation";

/** What the model is asked to return. Amounts are rupees as printed. */
export interface RawBillScan {
  isBill: boolean;
  supplierName: string | null;
  supplierGstin: string | null;
  invoiceNumber: string | null;
  /** YYYY-MM-DD as the model read it (Indian bills print DD/MM/YYYY). */
  invoiceDate: string | null;
  /** State name or two-digit code, as printed. */
  placeOfSupply: string | null;
  lines: RawBillLine[];
  charges: { name: string; amount: number; gstRate: number | null }[];
  taxable: number | null;
  totalTax: number | null;
  total: number | null;
  /** Header fields the model could not read clearly. */
  unsure: string[];
}

export interface RawBillLine {
  description: string;
  code: string | null;
  hsn: string | null;
  qty: number;
  unit: string | null;
  /** Rate per unit before GST. */
  rate: number;
  discountPercent: number | null;
  discountAmount: number | null;
  gstRate: number | null;
  /** The line's taxable amount as printed, to check qty × rate. */
  amount: number | null;
  unsure: boolean;
}

export const GST_RATES: readonly GstRate[] = [0, 5, 18, 40];

export interface ScanParty {
  id: string;
  name: string;
  gstin?: string | null;
}
export interface ScanItem {
  id: string;
  name: string;
  code: string;
  hsn: string;
  barcode?: string | null;
  unit: string;
  gstRate: number;
}

export interface ScannedLine {
  description: string;
  code?: string;
  hsn?: string;
  unit?: string;
  qty: number;
  /** Paise per unit before GST. */
  rate: Paise;
  discountPercent?: number;
  discountAmount?: Paise;
  /** The GST rate printed, when it is one the app can use. */
  gstRate?: GstRate;
  itemId?: string;
  matchedBy?: "code" | "name" | "hsn";
  /** Close items to offer when nothing matched for sure. */
  suggestions: string[];
}

export interface BillScanReview {
  isBill: boolean;
  supplier: {
    name: string;
    gstin: string;
    stateCode?: string;
    partyId?: string;
    matchedBy?: "gstin" | "name";
  };
  date?: ISODate;
  supplierInvoiceNo?: string;
  placeOfSupply?: string;
  interState: boolean;
  lines: ScannedLine[];
  charges: { name: string; amount: Paise; gstRate: GstRate }[];
  totals: {
    printed: Paise | null;
    computed: Paise;
    taxable: Paise;
    tax: Paise;
  };
  /** `field` is a path like "date", "supplier.gstin", "lines.2.rate" or "totals". */
  warnings: { field: string; message: string }[];
}

/** Rupees from the model to whole paise; null for anything not a finite number. */
export function scanPaise(rupees: number | null | undefined): Paise | null {
  if (rupees === null || rupees === undefined || !Number.isFinite(rupees))
    return null;
  return Math.round(Number(rupees.toFixed(2)) * 100);
}

const clean = (s: string | null | undefined, max = 120) =>
  (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Lower case, no punctuation, no "pvt ltd"-style endings. */
export function matchKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(
      /\b(m s|messrs|pvt|private|ltd|limited|llp|co|company|and sons)\b/g,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}

// Sizes and units ("1 kg", "500 ml") say nothing about which product it is.
const SIZE_WORD = /^(\d+[a-z]*|kg|g|gm|l|ltr|ml|pcs|pc|nos|w|pack|box)$/;
const words = (s: string) =>
  new Set(
    matchKey(s)
      .split(" ")
      .filter((w) => w && !SIZE_WORD.test(w)),
  );

/** Share of the shorter name's words found in the other (0..1). */
function overlap(a: string, b: string) {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return 0;
  let hits = 0;
  for (const w of x) if (y.has(w)) hits++;
  return hits / Math.min(x.size, y.size);
}

/** A real YYYY-MM-DD calendar date, or undefined. */
function calendarDate(value: string | null): ISODate | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value?.trim() ?? "");
  if (!m) return undefined;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]
    ? (value!.trim() as ISODate)
    : undefined;
}

function stateCodeOf(value: string | null): string | undefined {
  const v = clean(value).toLowerCase();
  if (!v) return undefined;
  const code = /^\d{1,2}\b/.exec(v)?.[0]?.padStart(2, "0");
  if (code && STATES.some((s) => s.code === code)) return code;
  return STATES.find(
    (s) => v === s.name.toLowerCase() || v.includes(s.name.toLowerCase()),
  )?.code;
}

/** Find the supplier: same GSTIN first, then the same name. */
export function matchParty(
  name: string,
  gstin: string,
  parties: ScanParty[],
): { partyId?: string; matchedBy?: "gstin" | "name"; conflict?: ScanParty } {
  if (gstin) {
    const hit = parties.find((p) => p.gstin?.toUpperCase() === gstin);
    if (hit) return { partyId: hit.id, matchedBy: "gstin" };
  }
  const key = matchKey(name);
  if (!key) return {};
  const named = parties.find((p) => matchKey(p.name) === key);
  if (!named) return {};
  // Same name, different GSTIN: a different business (or a misread); never pick it silently.
  if (gstin && named.gstin && named.gstin.toUpperCase() !== gstin)
    return { conflict: named };
  return { partyId: named.id, matchedBy: "name" };
}

/** Find the item: code or barcode, then name, then an HSN only one item has. */
export function matchItem(
  line: { description: string; code?: string; hsn?: string },
  items: ScanItem[],
): Pick<ScannedLine, "itemId" | "matchedBy" | "suggestions"> {
  const code = line.code?.toLowerCase();
  if (code) {
    const hit = items.find(
      (i) =>
        (i.code && i.code.toLowerCase() === code) ||
        (i.barcode && i.barcode.toLowerCase() === code),
    );
    if (hit) return { itemId: hit.id, matchedBy: "code", suggestions: [] };
  }
  const key = matchKey(line.description);
  const named = key ? items.find((i) => matchKey(i.name) === key) : undefined;
  if (named) return { itemId: named.id, matchedBy: "name", suggestions: [] };
  const close = items
    .map((i) => ({ id: i.id, score: overlap(line.description, i.name) }))
    .filter((x) => x.score >= 0.5)
    .sort((a, b) => b.score - a.score);
  const sameHsn = line.hsn ? items.filter((i) => i.hsn === line.hsn) : [];
  if (sameHsn.length === 1 && (!close.length || close[0].id === sameHsn[0].id))
    return {
      itemId: sameHsn[0].id,
      matchedBy: "hsn",
      suggestions: close.slice(1, 4).map((x) => x.id),
    };
  return { suggestions: close.slice(0, 3).map((x) => x.id) };
}

const UNSURE: Record<string, [field: string, label: string]> = {
  supplierName: ["supplier.name", "the supplier's name"],
  supplierGstin: ["supplier.gstin", "the supplier's GSTIN"],
  invoiceNumber: ["supplierInvoiceNo", "the bill number"],
  invoiceDate: ["date", "the bill date"],
  placeOfSupply: ["placeOfSupply", "the place of supply"],
  total: ["totals", "the bill total"],
};

/** Totals may differ from the printed ones by round-off; anything more is flagged. */
export const SCAN_TOTAL_TOLERANCE: Paise = 100;

/**
 * Turn a checked model answer into a purchase draft with warnings. Matching
 * uses only the firm's own parties and items; GST comes from what is printed
 * and the item masters, never invented.
 */
export function reviewBillScan(
  raw: RawBillScan,
  ctx: {
    firmStateCode: string;
    today: ISODate;
    parties: ScanParty[];
    items: ScanItem[];
  },
): BillScanReview {
  const warnings: BillScanReview["warnings"] = [];
  const warn = (field: string, message: string) => {
    if (!warnings.some((w) => w.field === field && w.message === message))
      warnings.push({ field, message });
  };
  if (!raw.isBill)
    warn(
      "file",
      "This doesn't look like a purchase bill. Check the photo and fill the form yourself.",
    );

  // Supplier
  const name = clean(raw.supplierName, 120);
  const gstin = clean(raw.supplierGstin, 20)
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");
  const gstinError = gstin ? gstinProblem(gstin) : null;
  if (gstinError)
    warn(
      "supplier.gstin",
      `The GSTIN read from the bill (${gstin}) looks wrong: ${gstinError}`,
    );
  const goodGstin = gstin && !gstinError ? gstin : "";
  const party = matchParty(name, goodGstin, ctx.parties);
  if (party.conflict)
    warn(
      "supplier",
      `${party.conflict.name} in your books has GSTIN ${party.conflict.gstin}, but the bill shows ${goodGstin}. Check which supplier this is.`,
    );
  else if (!party.partyId)
    warn(
      "supplier",
      name
        ? `${name} isn't in your suppliers yet. Add them or pick one.`
        : "The supplier's name couldn't be read. Pick the supplier.",
    );
  const supplierState = goodGstin ? stateFromGstin(goodGstin) : undefined;

  // Bill number and date
  const supplierInvoiceNo = clean(raw.invoiceNumber, 60) || undefined;
  if (!supplierInvoiceNo)
    warn("supplierInvoiceNo", "The bill number couldn't be read.");
  const date = calendarDate(raw.invoiceDate);
  if (!date) warn("date", "The bill date couldn't be read. Check the date.");
  else if (date > ctx.today)
    warn("date", "The bill date read is in the future. Check the date.");

  const placeOfSupply = stateCodeOf(raw.placeOfSupply) ?? supplierState;
  const interState = (supplierState ?? ctx.firmStateCode) !== ctx.firmStateCode;
  if (
    supplierState &&
    placeOfSupply &&
    placeOfSupply !== ctx.firmStateCode &&
    !interState
  )
    warn(
      "placeOfSupply",
      "The place of supply on the bill isn't your state. Check the bill's GST.",
    );

  for (const key of raw.unsure)
    if (UNSURE[key])
      warn(
        UNSURE[key][0],
        `The scan wasn't sure of ${UNSURE[key][1]}. Check it on the bill.`,
      );

  // Lines
  let taxable = 0;
  let tax = 0;
  const lines: ScannedLine[] = raw.lines.slice(0, 200).map((l, index) => {
    const at = `lines.${index}`;
    const description = clean(l.description, 200) || `Line ${index + 1}`;
    const qty = Math.round(Math.max(l.qty, 0) * 1000) / 1000;
    const rate = Math.max(scanPaise(l.rate) ?? 0, 0);
    const discountPercent =
      l.discountPercent && l.discountPercent > 0 && l.discountPercent <= 100
        ? l.discountPercent
        : undefined;
    const discountAmount = discountPercent
      ? undefined
      : (scanPaise(l.discountAmount) ?? 0) > 0
        ? scanPaise(l.discountAmount)!
        : undefined;
    const code = clean(l.code, 60) || undefined;
    const hsn = clean(l.hsn, 12).replace(/\s/g, "") || undefined;
    const match = matchItem({ description, code, hsn }, ctx.items);
    const item = ctx.items.find((i) => i.id === match.itemId);
    const printedRate =
      l.gstRate === null ? undefined : GST_RATES.find((r) => r === l.gstRate);
    if (l.gstRate !== null && printedRate === undefined)
      warn(
        `${at}.gstRate`,
        `The bill shows ${l.gstRate}% GST on ${description}, which isn't a current rate. Check the item's GST rate.`,
      );
    else if (l.gstRate === null)
      warn(`${at}.gstRate`, `The GST rate of ${description} couldn't be read.`);
    if (item && printedRate !== undefined && item.gstRate !== printedRate)
      warn(
        `${at}.gstRate`,
        `The bill charges ${printedRate}% GST on ${description}; the item ${item.name} is set at ${item.gstRate}%.`,
      );
    if (!item)
      warn(
        `${at}.itemId`,
        `No item matches “${description}”. Pick an item or add it.`,
      );
    if (qty <= 0 || rate <= 0)
      warn(`${at}.rate`, `The quantity or rate of ${description} is missing.`);
    if (l.unsure)
      warn(`${at}`, `The scan wasn't sure of ${description}. Check it.`);
    if (
      item &&
      l.unit &&
      l.unit.trim().toLowerCase() !== item.unit.toLowerCase()
    )
      warn(
        `${at}.unit`,
        `The bill counts ${description} in ${clean(l.unit, 20)}; the item uses ${item.unit}.`,
      );
    const gross = Math.round(qty * rate);
    const discount = discountPercent
      ? Math.round((gross * discountPercent) / 100)
      : Math.min(discountAmount ?? 0, gross);
    const lineTaxable = gross - discount;
    const printed = scanPaise(l.amount);
    if (
      printed !== null &&
      Math.abs(printed - lineTaxable) > SCAN_TOTAL_TOLERANCE &&
      Math.abs(printed - gross) > SCAN_TOTAL_TOLERANCE
    )
      warn(
        `${at}.rate`,
        `${description}: ${qty} × rate doesn't come to the ₹${(printed / 100).toFixed(2)} printed. Check the quantity and rate.`,
      );
    taxable += lineTaxable;
    const t = calcTax(lineTaxable, (l.gstRate ?? 0) as GstRate, interState);
    tax += t.cgst + t.sgst + t.igst;
    return {
      description,
      code,
      hsn,
      unit: clean(l.unit, 20) || undefined,
      qty,
      rate,
      discountPercent,
      discountAmount,
      gstRate: printedRate,
      ...match,
    };
  });
  if (!lines.length) warn("lines", "No items could be read from the bill.");

  const charges = raw.charges.slice(0, 20).flatMap((c, index) => {
    const amount = scanPaise(c.amount) ?? 0;
    if (amount <= 0) return [];
    const rate = GST_RATES.find((r) => r === c.gstRate);
    if (rate === undefined)
      warn(
        `charges.${index}`,
        `Check the GST on the charge ${clean(c.name, 60) || "on the bill"}.`,
      );
    taxable += amount;
    const t = calcTax(amount, (c.gstRate ?? 0) as GstRate, interState);
    tax += t.cgst + t.sgst + t.igst;
    return [
      {
        name: clean(c.name, 60) || "Charges",
        amount,
        gstRate: rate ?? 0,
      },
    ];
  });

  const computed = roundToRupee(taxable + tax);
  const printed = scanPaise(raw.total);
  if (printed === null) warn("totals", "The bill total couldn't be read.");
  else if (Math.abs(printed - computed) > SCAN_TOTAL_TOLERANCE)
    warn(
      "totals",
      `The lines add up to ₹${(computed / 100).toFixed(2)}, but the bill's total is ₹${(printed / 100).toFixed(2)}. Check the lines before saving.`,
    );
  const printedTaxable = scanPaise(raw.taxable);
  if (
    printedTaxable !== null &&
    Math.abs(printedTaxable - taxable) > SCAN_TOTAL_TOLERANCE
  )
    warn(
      "totals",
      `The taxable value adds up to ₹${(taxable / 100).toFixed(2)}, but the bill shows ₹${(printedTaxable / 100).toFixed(2)}.`,
    );

  return {
    isBill: raw.isBill,
    supplier: {
      name,
      gstin: goodGstin || gstin,
      stateCode: supplierState,
      partyId: party.partyId,
      matchedBy: party.matchedBy,
    },
    date,
    supplierInvoiceNo,
    placeOfSupply,
    interState,
    lines,
    charges,
    totals: { printed, computed, taxable, tax },
    warnings,
  };
}

/** A made-up bill from the demo books' supplier, to try scanning without an API key. */
export const SAMPLE_BILL_SCAN: RawBillScan = {
  isBill: true,
  supplierName: "Mathura Oil Mills",
  supplierGstin: "09AAEFM2210K1ZH",
  invoiceNumber: "MOM/2026/0418",
  invoiceDate: "2026-12-02",
  placeOfSupply: "09-Uttar Pradesh",
  lines: [
    {
      description: "Fortune Mustard Oil 1 Ltr",
      code: "FMO-1L",
      hsn: "1514",
      qty: 24,
      unit: "Nos",
      rate: 160,
      discountPercent: null,
      discountAmount: null,
      gstRate: 5,
      amount: 3840,
      unsure: false,
    },
    {
      description: "Philips LED Bulb 9W",
      code: null,
      hsn: "8539",
      qty: 48,
      unit: "Nos",
      rate: 62,
      discountPercent: 5,
      discountAmount: null,
      gstRate: 18,
      amount: 2827.2,
      unsure: false,
    },
    {
      description: "Surf Excel Easy Wash 1 kg",
      code: null,
      hsn: "3402",
      qty: 10,
      unit: "Pcs",
      rate: 95,
      discountPercent: null,
      discountAmount: null,
      gstRate: 18,
      amount: 950,
      unsure: true,
    },
  ],
  charges: [{ name: "Freight", amount: 250, gstRate: 18 }],
  taxable: 7867.2,
  totalTax: 916.9,
  total: 8784,
  unsure: ["invoiceDate"],
};
