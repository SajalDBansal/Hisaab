import type { ChequeLayout } from "./print/cheque";
import type { TcsCollection } from "./accounting/taxSections";
import type { ChallanType } from "./accounting/challans";
import type { CustomFieldValues } from "./customFields";
/**
 * Shared data types for Hisaab.
 *
 * These shapes are what the mock services return today and what the real
 * REST API should return later, so the backend can reuse this file.
 *
 * Money rule: every amount is an integer number of PAISE (₹1 = 100 paise).
 * Never store rupees as decimals — use helpers in `money.ts` to convert.
 */

/** Integer amount in paise. ₹12.50 is stored as 1250. */
export type Paise = number;
import type { DeliverySnapshot, CommissionSnapshot } from "./associateTypes";
import type { OpeningBill } from "./accounting/openingImport";
export type { DeliverySnapshot, CommissionSnapshot } from "./associateTypes";

/** Date as an ISO string "YYYY-MM-DD" (no time, no timezone). */
export type ISODate = string;

export type ID = string;

// ---------------------------------------------------------------------------
// Firm
// ---------------------------------------------------------------------------

/**
 * How the firm deals with GST (chosen when the firm is created, changeable in Firm profile):
 *   regular       – charges GST on sales, claims input tax on purchases (GSTR-1, GSTR-3B)
 *   composition   – can't charge GST; issues bills of supply; pays a flat % of turnover (CMP-08)
 *   unregistered  – GST switched off: no GST anywhere in the app
 */
export type GstRegistration = "regular" | "composition" | "unregistered";

/** Same choice as the app talks about it. `off` = not registered, GST hidden. */
export type GstMode = "regular" | "composition" | "off";

/** Composition rate depends on the business: traders/manufacturers 1%, restaurants 5%, other services 6%. */
export type CompositionType = "trader" | "restaurant" | "services";

/** MSME enterprise class on the Udyam registration (MSMED Act 2006, s.7). */
export type MsmeType = "micro" | "small" | "medium";

/** How the business is owned (doc 37, T61). */
export type OwnershipType =
  | "proprietorship"
  | "partnership"
  | "llp"
  | "private-limited"
  | "public-limited"
  | "one-person-company"
  | "huf"
  | "trust-society"
  | "other";

/** What the business mainly does (doc 37, T61). */
export type BusinessType =
  | "retail"
  | "wholesale"
  | "distribution"
  | "manufacturing"
  | "services"
  | "other";

/**
 * Optional statutory details of the firm (doc 37, T61). Empty fields are left
 * out. Some are printed on bills (FSSAI, drug licence, CIN, Udyam).
 */
export interface FirmStatutory {
  ownershipType?: OwnershipType;
  businessType?: BusinessType;
  /** Free text, e.g. "Pharmacy" or "Building material". */
  industry?: string;
  /** Company CIN (21 characters) or LLPIN (AAA-0000). */
  cin?: string;
  /** TDS/TCS account number, e.g. DELA12345B. */
  tan?: string;
  /** Udyam registration number, e.g. UDYAM-UP-09-0012345. */
  udyamNumber?: string;
  msmeType?: MsmeType;
  /** Importer-exporter code (10 characters). */
  iec?: string;
  /** FSSAI licence or registration number (14 digits). */
  fssai?: string;
  /** Drug licence number(s), free text, e.g. "20B/UP/123, 21B/UP/124". */
  drugLicence?: string;
  website?: string;
}

export interface Firm extends FirmStatutory {
  id: ID;
  name: string;
  city: string;
  state: string;
  /** Two-digit GST state code, e.g. "09" for Uttar Pradesh. */
  stateCode: string;
  gstin: string;
  gstRegistration: GstRegistration;
  /** Composition firms only: decides the flat tax rate. */
  compositionType?: CompositionType;
  /** First day of the current financial year, e.g. "2026-04-01". */
  fyStart: ISODate;
  /** Printed on invoices. */
  address?: string;
  phone?: string;
  email?: string;
  pan?: string;
}

/** Firm fields the owner can edit in Settings. */
export type FirmUpdate = Partial<
  Pick<
    Firm,
    | "name"
    | "address"
    | "city"
    | "phone"
    | "email"
    | "gstin"
    | "pan"
    | "gstRegistration"
    | "compositionType"
  >
> & {
  /** Statutory details: "" clears a field. */
  [K in keyof FirmStatutory]?: FirmStatutory[K] | "";
};

// ---------------------------------------------------------------------------
// Parties (customers and suppliers)
// ---------------------------------------------------------------------------

export type PartyType = "customer" | "supplier";

export interface Party {
  version?: number;
  /** Custom field values by field key (doc 37, T07). */
  customFields?: CustomFieldValues;
  id: ID;
  name: string;
  type: PartyType;
  phone: string;
  city: string;
  stateCode: string;
  /** Empty for unregistered parties. */
  gstin?: string;
  /** Days of credit allowed; used to compute the due date of a bill. */
  creditDays: number;
  /** 0 means no credit limit. */
  creditLimit: Paise;
  /**
   * Opening balance on the books-beginning date.
   * Positive = they owe us (receivable), negative = we owe them (payable).
   */
  openingBalance: Paise;
  /** Explicit GST share; the remainder belongs to the non-GST book. */
  openingGstBalance?: Paise;
  openingDate: ISODate;
  /** Immutable bill-wise partition of the net opening; never an additional balance. */
  openingBills?: OpeningBill[];
  /**
   * Suppliers only (doc 37, T30): the supplier's MSME class from its Udyam
   * registration. Missing = not an MSME. Micro and small suppliers must be paid
   * within 45 days (MSMED Act s.15).
   */
  msmeType?: MsmeType;
  /** The supplier's Udyam registration number, when known. */
  udyamNumber?: string;
  /** Price list for this party's bills (doc 37, T36); missing = the firm default. */
  priceListId?: ID;
  /** For emailed bills and reminders (doc 37, T14). */
  email?: string;
  /** false = never send this party automatic reminders (T64). */
  autoReminders?: boolean;
}

/** What the party form sends when adding or editing a party. */
export type PartyInput = Omit<
  Party,
  | "id"
  | "version"
  | "openingDate"
  | "openingGstBalance"
  | "openingBills"
  | "msmeType"
  | "udyamNumber"
  | "priceListId"
> & {
  /** Left out = keep the stored one (older apps); null = none. */
  priceListId?: ID | null;
  /** Left out = keep what is stored (older apps); null = not an MSME. */
  msmeType?: MsmeType | null;
  udyamNumber?: string | null;
};

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

export type GstRate = 0 | 5 | 18 | 40;

/**
 * How GST treats an item:
 *   taxable — GST at 5, 18 or 40%
 *   nil     — nil-rated, GST at 0% (e.g. salt)
 *   exempt  — exempt from GST (e.g. fresh milk, loose atta)
 *   nongst  — outside GST altogether (e.g. petrol, diesel, liquor); billed separately
 */
export type TaxType = "taxable" | "nil" | "exempt" | "nongst";

/** Report filter: GST = goods/bills with GST charged, Non-GST = nil, exempt and non-GST. */
export type TaxScope = "all" | "gst" | "nongst";
export type BookScope = Exclude<TaxScope, "all">;

/**
 * Sale document: Tax invoice when any line has GST, otherwise Bill of supply.
 * Composition firms always issue a Bill of supply; firms without GST a plain Invoice.
 */
export type SaleDocType = "tax-invoice" | "bill-of-supply" | "invoice";

export interface AltUnit {
  /** e.g. "Box" */
  name: string;
  /** How many base units in one alternate unit, e.g. 1 Box = 12 Nos. */
  factor: number;
}

/** Goods carry stock; services (SAC code in `hsn`) never do (doc 37, T39). */
export type ItemKind = "goods" | "service";

/** A variant attribute on a parent item (doc 37, T35), e.g. Size: S, M, L. */
export interface VariantAttribute {
  name: string;
  values: string[];
}
/** One attribute value of a variant item, e.g. { name: "Size", value: "M" }. */
export interface VariantValue {
  name: string;
  value: string;
}

export interface Item {
  version?: number;
  /** Variant parents (doc 37, T35): the attributes its variants are made from. */
  variantAttributes?: VariantAttribute[];
  /** Variant items: the parent they were made from, and their attribute values. */
  parentId?: ID;
  variantValues?: VariantValue[];
  /** Missing on older items = goods. */
  kind?: ItemKind;
  /** Hidden from the sale item picker; can still be bought (doc 37, T39). */
  notForSale?: boolean;
  /** Free-form labels for filtering the items list (doc 37, T39). */
  tags?: string[];
  /**
   * Maximum stock (doc 37, T37); above it the item shows as over-stocked.
   * `reorderLevel` is the minimum stock level. Missing or 0 = no maximum.
   */
  maxStock?: number;
  /** Custom field values by field key (doc 37, T07). */
  customFields?: CustomFieldValues;
  id: ID;
  name: string;
  code: string;
  hsn: string;
  group: string;
  /** Taxable items use 5/18/40%; the other types always have gstRate 0. */
  taxType: TaxType;
  gstRate: GstRate;
  /** Base unit, e.g. "Nos" or "Kg". Quantities are stored in this unit. */
  unit: string;
  altUnit?: AltUnit;
  /** Prices are per base unit. */
  purchasePrice: Paise;
  salePrice: Paise;
  mrp: Paise;
  /** Minimum stock level: below it the item is low on stock. */
  reorderLevel: number;
  openingStock: number;
  /** Opening valuation is independent of the editable default buying price. */
  openingCost?: Paise;
  openingBookScope?: BookScope;
  openingLots?: OpeningStockLot[];
  batch?: { number: string; expiry: ISODate };
  /**
   * Minimum stock per godown (doc 37, T32), by godown id ("main" for the main
   * godown). Used only while the godowns module is on.
   */
  godownLevels?: Record<string, number>;
  /** Each unit has a serial / IMEI number (doc 37, T33), while the serials module is on. */
  trackSerials?: boolean;
  /** Barcode printed on labels and scanned on bills (doc 37, T34); unique per firm. */
  barcode?: string;
}

/** A place stock is kept (doc 37, T32). The main godown is built in and not stored. */
export interface Godown {
  id: ID;
  name: string;
  address?: string;
  /** Switched-off godowns can't take new stock; their stock can still move out. */
  active: boolean;
  version?: number;
}

/** One lot's stock moved between godowns at cost; no ledger postings (doc 37, T32). */
export interface StockTransferLine {
  itemId: ID;
  lotId: string;
  qty: number;
  /** Serial numbers moved (doc 37, T33). */
  serials?: string[];
}

/** A stock transfer: a journal entry with no postings that moves lots between godowns. */
export interface StockTransfer {
  /** Missing = the main godown. */
  fromGodownId?: ID;
  toGodownId?: ID;
  /** Job work (doc 37, T41): stock goes to, or comes back from, this job worker. */
  fromJobWorkerId?: ID;
  toJobWorkerId?: ID;
  lines: StockTransferLine[];
  reason?: string;
}

/** An item and quantity (base unit) on a job work entry (doc 37, T41). */
export interface JobWorkLine {
  itemId: ID;
  qty: number;
}

/**
 * Job work (doc 37, T41): an order, or material sent / received. Out = you
 * send material to a job worker (the stock moves with the entry's transfer
 * and production); in = a principal's material, kept as quantities only.
 */
export interface JobWork {
  kind: "order" | "send" | "receive";
  side: "out" | "in";
  partyId: ID;
  orderId?: ID;
  lines: JobWorkLine[];
  /** Orders: goods expected back (out) or to deliver (in); receives: goods made. */
  output?: JobWorkLine[];
  dueDate?: ISODate;
  note?: string;
}

/** One component of a bill of materials (doc 37, T40), per the BOM's output quantity. */
export interface BomComponent {
  itemId: ID;
  qty: number;
  /** Extra used up in making, as a percentage of `qty` (0-100). */
  wastagePct?: number;
}

/** A bill of materials (doc 37, T40): what `outputQty` units of a finished item use. */
export interface Bom {
  id: ID;
  /** The finished item; one BOM per item. */
  itemId: ID;
  outputQty: number;
  components: BomComponent[];
  note?: string;
  active: boolean;
  version?: number;
}

/** Stock a production consumed from one lot, at its FIFO cost. */
export interface ProductionComponent {
  itemId: ID;
  lotId: string;
  qty: number;
  stockCost: Paise;
}

/**
 * A production entry (doc 37, T40): a journal with no postings that consumes
 * components oldest first and makes a finished lot valued at their cost.
 */
export interface Production {
  /** The finished item and how many units (base unit) were made. */
  itemId: ID;
  qty: number;
  /** Value of the finished lot: the components' FIFO cost. */
  stockCost: Paise;
  bookScope: BookScope;
  /** Where the finished goods go and, without a job worker, where components come from. */
  godownId?: ID;
  /** Job work (doc 37, T41): components were with this job worker and turned into the goods there. */
  jobWorkerId?: ID;
  bomId?: ID;
  components: ProductionComponent[];
  note?: string;
}

/** A unit of measure the firm uses, e.g. Nos, Kg, Tray. */
export interface UnitDef {
  /** Shown on bills and stock, e.g. "Kg". Items store this name. */
  name: string;
  /** GST unit quantity code, e.g. "KGS" (used in GSTR-1). */
  uqc: string;
  /** Switched-off units are hidden when adding items. */
  enabled: boolean;
  /** Comes with the app (can be switched off, not deleted). */
  builtIn: boolean;
}

/** What the item form sends when adding or editing an item. */
export type ItemInput = Omit<Item, "id">;

export interface OpeningStockLot {
  id: string;
  qty: number;
  unitCost: Paise;
  bookScope: BookScope;
}

/** Frozen lot movement paired with a balanced journal, never a taxable invoice. */
export interface InventoryAdjustment {
  kind: "count" | "damage" | "landed-cost" | "reversal";
  itemId: ID;
  lotId: string;
  quantity: number;
  value: Paise;
  reason: string;
  reversesId?: ID;
  /** The godown whose stock was counted or damaged (doc 37, T32); missing = main. */
  godownId?: ID;
  /** Serial numbers removed (loss, count down) or added (count up), doc 37 T33. */
  serials?: string[];
}

// ---------------------------------------------------------------------------
// Ledgers (only the ones the app needs to pick today)
// ---------------------------------------------------------------------------

export type LedgerKind = "cash" | "bank";

export interface Ledger {
  id: ID;
  name: string;
  kind: LedgerKind;
  /** Short label for lists, e.g. "HDFC ··4521". */
  shortName: string;
  openingBalance: Paise;
  openingGstBalance?: Paise;
  /** Bank accounts: where each field prints on this bank's cheque leaf (doc 37, T46). */
  chequeLayout?: ChequeLayout;
  version?: number;
}

// ---------------------------------------------------------------------------
// Vouchers
// ---------------------------------------------------------------------------

export type VoucherType =
  | "sale"
  | "purchase"
  | "receipt"
  | "payment"
  | "expense"
  | "journal"
  /** Sales return: goods back from a customer, reduces what they owe. */
  | "credit-note"
  /** Purchase return: goods back to a supplier, reduces what we owe. */
  | "debit-note"
  /** Money moved between cash and bank (deposit, withdrawal, bank to bank). */
  | "contra"
  // Documents that don't touch the books until they become a bill:
  /** Quotation for a customer. */
  | "estimate"
  /** Priced invoice sent before the sale, for an advance or approval. Not a tax invoice. */
  | "proforma"
  /** Customer's confirmed order. */
  | "sales-order"
  /** Goods sent before the invoice (delivery challan). Moves stock until it is billed. */
  | "delivery-note"
  /** Order placed with a supplier. */
  | "purchase-order";

/** Estimates and orders: they turn into a bill (or another document) later. */
export type OrderType =
  "estimate" | "proforma" | "sales-order" | "delivery-note" | "purchase-order";

export type VoucherStatus = "draft" | "posted" | "cancelled";

export type PaymentMode = "cash" | "upi" | "bank" | "cheque" | "card";

/** Monetary components frozen when a goods return is issued. */
export interface ReturnAmounts {
  taxable: Paise;
  discount: Paise;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  roundOff: Paise;
}

/** One item row on a sale or purchase invoice. */
export interface InvoiceLine {
  /** Issued return components; absent on historical notes that used invoice maths. */
  returnAmounts?: ReturnAmounts;
  orderLineId?: ID;
  orderSourceLineId?: ID;
  stockFulfilledById?: ID;
  /** Stable purchase lot, shared by sales and returns using that stock. */
  stockLotId?: string;
  stockCost?: Paise;
  bookScope?: BookScope;
  /** Purchases: the batch bought and when it expires (doc 37, T38); carried by its stock lot. */
  batchNumber?: string;
  expiryDate?: ISODate;
  /**
   * Godown the stock comes from (sales, challans, debit notes) or goes into
   * (purchases, credit notes), doc 37 T32. Missing = the main godown.
   */
  godownId?: ID;
  /**
   * Serial / IMEI numbers of the units on the line (doc 37, T33): bought,
   * sold, returned or sent back. One per base unit for serial-tracked items.
   */
  serials?: string[];
  itemId: ID;
  /** Quantity as entered: in the item's base unit, or in `per.unit` when set (e.g. 2 Box). */
  qty: number;
  /** Rate per the same unit as `qty`. */
  rate: Paise;
  /**
   * Set when the quantity was entered in the item's second unit, e.g. { unit: "Box", factor: 12 }.
   * The factor is saved with the bill, so changing the item later doesn't change old bills.
   * Stock moves by qty × factor base units.
   */
  per?: { unit: string; factor: number };
  /** Discount as a percentage (0-100). Use either this or discountAmount. */
  discountPercent?: number;
  /** Flat discount for the whole line. */
  discountAmount?: Paise;
  /**
   * This line's share of the bill-level (subtotal) discount, worked out when the
   * bill is saved (doc 37, T09). GST is charged on the value after it.
   */
  billDiscountShare?: Paise;
  gstRate: GstRate;
  /** Copied from the item when the bill is saved. Missing on old data = taxable (or nil at 0%). */
  taxType?: TaxType;
  /** Credit/debit notes only: index of the line on the original bill being returned. */
  sourceLine?: number;
  /**
   * Saved with exact whole-number maths for qty × rate and percentage discounts.
   * Missing on older lines, which keep the floating-point totals they were issued with.
   */
  exactMath?: boolean;
}

/** Freight, packing etc. added on top of the items. */
export interface ExtraCharge {
  name: string;
  amount: Paise;
  gstRate: GstRate;
  /** The firm's charge head this came from (doc 37, T09); absent on free-typed charges like Freight. */
  headId?: string;
  /** GST treatment frozen from the head; absent = taxed at `gstRate` (older charges). */
  taxType?: TaxType;
  /** SAC printed in the HSN summary; absent = 9965 (freight). */
  sac?: string;
  /** Account key the charge posts to, frozen when saved, e.g. "income:Packing Charged". */
  account?: string;
}

/** A charge the firm sets up once and picks on bills: packing, insurance, loading (doc 37, T09). */
export interface ChargeHead {
  id: string;
  name: string;
  /** Taxable at `gstRate`, exempt, or outside GST. */
  taxType: "taxable" | "exempt" | "nongst";
  gstRate: GstRate;
  sac?: string;
  /** Income ledger on sales; default "<name> Charged". */
  salesLedger?: string;
  /** Expense ledger on purchases; default the head's name. */
  purchaseLedger?: string;
  active: boolean;
}

/** Bill-level discount as entered: a percentage of the items' value or a flat amount. */
export interface BillDiscountInput {
  percent?: number;
  amount?: Paise;
}

/** Bill-level discount as saved: `amount` is what was given, spread over the lines. */
export interface BillDiscount {
  percent?: number;
  amount: Paise;
}

/** Part of a receipt/payment that settles a specific bill. */
export interface Allocation {
  /** The sale or purchase voucher being settled. */
  voucherId: ID;
  amount: Paise;
}

/**
 * A retail (walk-in) sale (doc 37, T02): paid in full when made and numbered in
 * its own series. The buyer's name and phone are optional and only printed.
 */
export interface RetailDetails {
  name?: string;
  phone?: string;
}

export interface Voucher {
  /** Sales, estimates, proformas, sales orders and challans (doc 37, T10). */
  salespersonId?: ID;
  /** Retail sales only (doc 37, T02); missing on every other voucher. */
  retail?: RetailDetails;
  /** The user who made it (for roles limited to their own records, doc 37). */
  createdBy?: string;
  /** Header custom field values by field key (doc 37, T07). */
  customFields?: CustomFieldValues;
  inventoryAdjustment?: InventoryAdjustment;
  /** Stock transfers between godowns (doc 37, T32): a journal with no postings. */
  stockTransfer?: StockTransfer;
  /** Production (doc 37, T40): components into a finished lot, no postings. */
  production?: Production;
  /** Job work orders and material entries (doc 37, T41); no postings. */
  jobWork?: JobWork;
  delivery?: DeliverySnapshot;
  commission?: CommissionSnapshot;
  fulfillmentManaged?: boolean;
  fulfillmentStatus?: "open" | "partial" | "converted";
  settlementKind?: string;
  settlementSourceVoucherId?: ID;
  settlementLocked?: boolean;
  settlementAllocations?: Allocation[];
  bookScope?: BookScope;
  version?: number;
  id: ID;
  type: VoucherType;
  /** Human number, e.g. "SI/26-27/0149". */
  number: string;
  date: ISODate;
  status: VoucherStatus;
  partyId?: ID;
  /** Master details frozen when issued; legacy snapshots use the migration-time values. */
  snapshot?: VoucherSnapshot;

  // Sale / purchase
  lines?: InvoiceLine[];
  charges?: ExtraCharge[];
  /** Subtotal discount (doc 37, T09); each line carries its share in `billDiscountShare`. */
  billDiscount?: BillDiscount;
  /** True when the party is in another state (IGST instead of CGST + SGST). */
  interState?: boolean;
  dueDate?: ISODate;
  /** Supplier's own invoice number, purchases only. */
  supplierInvoiceNo?: string;
  /** Sales only: Tax invoice or Bill of supply (decided from the lines when saved). */
  docType?: SaleDocType;
  /**
   * The firm's GST mode when this voucher was saved (missing = regular, older data).
   * Kept on the voucher so a firm that registers later doesn't change old bills.
   */
  taxMode?: GstMode;
  /** Credit/debit notes: the sale or purchase bill being returned against. */
  againstId?: ID;
  /** Credit/debit notes: why the goods came back, e.g. "Damaged". */
  noteReason?: string;
  /** Set when the voucher is cancelled. */
  cancelReason?: string;
  cancelledAt?: string;
  /** Set when an invoice is edited after saving. */
  editedAt?: string;
  /** Contra: the cash/bank ledger the money went into (`ledgerId` is where it came from). */
  toLedgerId?: ID;
  /** Bank reconciliation: the date this entry showed up in the bank statement. */
  clearedOn?: ISODate;
  bankClearings?: Record<string, ISODate>;
  /** Estimates: quote valid until this date. */
  validUntil?: ISODate;
  /** Delivery challans (doc 37, T04): the purpose printed on it. */
  challanType?: ChallanType;
  /** Delivery challans: false = paperwork only; missing or true = it moved stock when issued. */
  challanStock?: boolean;
  /** The estimate / order this voucher was made from. */
  sourceId?: ID;
  /** Estimates / orders: the voucher it was turned into (it then stops being "open"). */
  convertedToId?: ID;

  // Receipt / payment / expense
  mode?: PaymentMode;
  /** Cash or bank ledger the money went in or out of. */
  ledgerId?: ID;
  reference?: string;
  allocations?: Allocation[];
  /** For expenses: what the money was spent on, e.g. "Freight". */
  expenseHead?: string;
  /** Payments only: tax deducted at source and kept back from the supplier. */
  tds?: TdsDeduction;
  /** Sales only: TCS collected on the bill, after GST (doc 37, T28). */
  tcs?: TcsCollection;

  /** Journals only: the free Dr/Cr lines. */
  journalLines?: JournalLine[];

  /**
   * Final amount of the voucher in paise.
   * For invoices this is the rounded grand total from `calcInvoice`.
   */
  amount: Paise;
  narration?: string;
  /** Saved on the phone but not yet sent to the server. */
  pendingSync?: boolean;
  createdAt: string;
}

export interface VoucherSnapshot {
  source: "issued" | "legacy";
  firm: Firm;
  party?: Party;
  items: Item[];
  units: UnitDef[];
  /** Snapshots frozen before numbering rules (migration 0031) have no `numbering`. */
  settings: Omit<InvoiceSettings, "numbering"> &
    Partial<Pick<InvoiceSettings, "numbering">>;
  bankName?: string;
}

/**
 * One line of a journal entry. `account` is an account key (see accounting/accounts.ts),
 * e.g. "expense:Salary", "party:c1" or "ledger:hdfc". Use either debit or credit, not both.
 */
export interface JournalLine {
  account: string;
  /** Display name saved with the line, e.g. "Salary". */
  name: string;
  debit: Paise;
  credit: Paise;
}

/** TDS kept back on a payment. `amount` is in paise; `rate` is a percentage (e.g. 2 or 0.1). */
export interface TdsDeduction {
  section: string;
  rate: number;
  amount: Paise;
}

// ---------------------------------------------------------------------------
// Inputs used by the create screens
// ---------------------------------------------------------------------------

/** A new sale or purchase invoice. */
export interface NewInvoiceInput {
  /** Sales only (doc 37, T10). On an edit, undefined keeps it and null clears it. */
  salespersonId?: ID | null;
  customFields?: CustomFieldValues;
  creditOverrideId?: ID;
  delivery?: { associateId: ID; reference: string } | null;
  commission?: { associateId: ID; rate?: number } | null;
  bookScope?: BookScope;
  partyId: ID;
  date: ISODate;
  lines: InvoiceLine[];
  charges: ExtraCharge[];
  /** Subtotal discount, spread over the lines when saved (doc 37, T09). */
  billDiscount?: BillDiscountInput;
  /** Purchases only: the supplier's own bill number. */
  supplierInvoiceNo?: string;
  /** Money received (sale) or paid (purchase) at the same time. Saved as a linked receipt/payment. */
  paidNow?: { amount: Paise; mode: PaymentMode; ledgerId: ID };
  narration?: string;
  /** The estimate / order this bill is made from; it is marked as converted. */
  sourceId?: ID;
  /** A retail sale (doc 37, T02): paid in full now and numbered in the retail series. */
  retail?: RetailDetails;
  /** Sales only, with TCS switched on (doc 37, T28): section and rate; on an edit, undefined keeps it and null clears it. */
  tcs?: { section: string; rate: number } | null;
}

/**
 * A walk-in sale (doc 37, T02). Without a party it goes to the firm's cash
 * customer; the whole bill is received now into the chosen cash or UPI account.
 */
export interface NewRetailSaleInput {
  customFields?: CustomFieldValues;
  partyId?: ID;
  /** Printed on the bill; the cash customer stays the party. */
  buyer?: RetailDetails;
  date: ISODate;
  lines: InvoiceLine[];
  billDiscount?: BillDiscountInput;
  paidBy: { mode: PaymentMode; ledgerId: ID };
  narration?: string;
}

/** A new receipt (money in from a customer) or payment (money out to a supplier). */
export interface NewMoneyInput {
  bookScope?: BookScope;
  partyId: ID;
  date: ISODate;
  /** Money that actually moved in or out of the cash/bank account. */
  amount: Paise;
  mode: PaymentMode;
  ledgerId: ID;
  reference?: string;
  /** Bills settled. For payments with TDS these can add up to amount + TDS. */
  allocations: Allocation[];
  /** Payments only. */
  tds?: TdsDeduction;
  narration?: string;
}

/** Money spent on a business expense (rent, freight, electricity …). */
export interface NewExpenseInput {
  bookScope?: BookScope;
  date: ISODate;
  expenseHead: string;
  /** Total paid. With `gst`, the server works it out from the taxable value. */
  amount: Paise;
  /**
   * GST shown on the supplier's bill, claimed as input credit (regular firms only).
   * Leave it out when the GST can't be claimed and enter the full amount instead.
   */
  gst?: { partyId: ID; rate: GstRate; taxable: Paise };
  mode: PaymentMode;
  ledgerId: ID;
  narration?: string;
}

/** A journal entry: any accounts, debits must equal credits. */
export interface NewJournalInput {
  bookScope?: BookScope;
  date: ISODate;
  lines: JournalLine[];
  narration?: string;
}

// ---------------------------------------------------------------------------
// Settings, team and documents
// ---------------------------------------------------------------------------

export type InvoiceTemplate = "classic" | "modern" | "compact";
/** How a bill is printed: a firm template, or the compact layout on a 58 mm roll ("compact" is 80 mm). */
export type PrintLayout = InvoiceTemplate | "compact-58";

/** UPI QR printed on sale bills with an amount due (doc 37, T18). */
export interface UpiQrSettings {
  /** e.g. "shreekrishna@hdfcbank" */
  upiId: string;
  /** Name the customer's UPI app shows, e.g. the firm's name. */
  payeeName: string;
}

export interface InvoiceSettings {
  template: InvoiceTemplate;
  /** Printed at the bottom of every sale invoice. */
  terms: string;
  showBankDetails: boolean;
  /** Bank ledger whose details are printed when showBankDetails is on. */
  bankLedgerId: ID;
  /** Printed under "Bank details" so customers can pay. */
  bankAccount?: BankAccount;
  /** Voucher number prefix per type, e.g. sale → "SI" gives "SI/26-27/0001". */
  prefixes: Record<VoucherType, string>;
  /** Sales with no GST (only nil, exempt or non-GST goods) get their own series, e.g. "BS/26-27/0001". */
  billOfSupplyPrefix: string;
  /** Number format per voucher type; a missing type uses DEFAULT_NUMBERING. */
  numbering: Partial<Record<VoucherType, NumberingRule>>;
  /** Charge heads picked on bills (doc 37, T09); missing = none set up. */
  chargeHeads?: ChargeHead[];
  /** Retail bills' own series (doc 37, T02), e.g. "RI" gives "RI/26-27/0001"; missing = "RI". */
  retailPrefix?: string;
  /** Thermal roll retail bills print on; missing = "80". */
  retailPaper?: "58" | "80";
  /** UPI QR on sale bills (doc 37, T18); null or missing = off. */
  upiQr?: UpiQrSettings | null;
}

/**
 * How a voucher type is numbered. With the year shown, numbers restart every
 * financial year (SI/26-27/0001). Without it there is one running sequence
 * (SI/0001), because numbers must stay unique and a yearly restart would repeat them.
 */
export interface NumberingRule {
  /** The lowest number to use; raising it skips ahead, it never goes back. */
  start: number;
  /** Minimum digits, padded with zeros (1-8). */
  digits: number;
  showYear: boolean;
}

/** A built-in role, or a custom role's id ("r_<uuid>", doc 37, T57). */
export type Role = "owner" | "accountant" | "sales" | "viewer" | `r_${string}`;

export interface TeamMember {
  id: ID;
  /** The member's login; in the demo the member id is the login id. */
  userId?: ID;
  name: string;
  phone: string;
  email?: string;
  role: Role;
  /** False until the invite is accepted. */
  active: boolean;
  lastActive?: ISODate;
}

export type DocumentKind =
  "bill" | "receipt" | "certificate" | "agreement" | "other";

/** A file kept against the books, e.g. a scanned supplier bill. */
export interface StoredDocument {
  id: ID;
  name: string;
  kind: DocumentKind;
  sizeKb: number;
  hasThumbnail?: boolean;
  uploadedOn: ISODate;
  contentType?:
    | "application/pdf"
    | "image/jpeg"
    | "image/png"
    | "image/heic"
    | "image/heif";
  folder?: string;
  accountKey?: string;
  entryDate?: ISODate;
  partyId?: ID;
  voucherId?: ID;
  note?: string;
}

export interface NewDocumentInput {
  name: string;
  kind: DocumentKind;
  partyId?: ID;
  voucherId?: ID;
  accountKey?: string;
  folder?: string;
  note?: string;
}

export interface DocumentFile {
  uri: string;
  name: string;
  contentType: string;
  sizeBytes: number;
}

export interface DocumentFilters {
  kinds?: DocumentKind[];
  partyIds?: ID[];
  accountKeys?: string[];
  voucherId?: ID;
  from?: ISODate;
  to?: ISODate;
  dateBy?: "entry" | "upload";
  folder?: string;
  search?: string;
}

/** A sales or purchase return: which lines of the original bill and how many come back. */
export interface NewNoteInput {
  /** The sale (credit note) or purchase (debit note) being returned against. */
  againstId: ID;
  date: ISODate;
  /** `index` is the line's position on the original bill; `qty` is in that line's unit. */
  lines: {
    index: number;
    qty: number;
    /** Credit notes: the godown the goods come back into; debit notes: where they leave from. */
    godownId?: ID;
    /** Serial numbers coming back / going back (doc 37, T33). */
    serials?: string[];
  }[];
  reason: string;
  narration?: string;
}

/** Bank account printed on invoices. */
export interface BankAccount {
  accountName: string;
  accountNumber: string;
  ifsc: string;
  /** e.g. "shreekrishna@hdfcbank" */
  upiId?: string;
}

/** Cash ↔ bank or bank ↔ bank transfer. */
export interface NewContraInput {
  bookScope?: BookScope;
  date: ISODate;
  fromLedgerId: ID;
  toLedgerId: ID;
  amount: Paise;
  reference?: string;
  narration?: string;
}

/** Estimate, sales order, delivery note or purchase order. */
export interface NewOrderInput {
  /** Customer-side orders only (doc 37, T10). */
  salespersonId?: ID | null;
  customFields?: CustomFieldValues;
  delivery?: { associateId: ID; reference: string } | null;
  commission?: { associateId: ID; rate?: number } | null;
  partyId: ID;
  date: ISODate;
  lines: InvoiceLine[];
  charges: ExtraCharge[];
  /** Subtotal discount, spread over the lines when saved (doc 37, T09). */
  billDiscount?: BillDiscountInput;
  /** Estimates only. Defaults to 15 days after the date. */
  validUntil?: ISODate;
  /** Delivery challans only: the purpose (default supply). */
  challanType?: ChallanType;
  /** Made from another document, e.g. a sales order from an estimate. */
  sourceId?: ID;
  narration?: string;
}

// ---------------------------------------------------------------------------
// App settings: payment reminders and firms
// ---------------------------------------------------------------------------

/** When customers get a WhatsApp payment reminder. */
export interface ReminderSettings {
  enabled: boolean;
  /** Remind this many days before the due date (0 = don't). */
  daysBefore: number;
  /** Remind on the due date itself. */
  onDueDate: boolean;
  /** While overdue, remind again every this many days (0 = only once). */
  repeatEvery: number;
  /** Skip customers who owe less than this. */
  minAmount: Paise;
  /** Email channel (doc 37, T64): email due reminders automatically. */
  emailEnabled?: boolean;
  /** Attach the statement of account to emailed reminders. */
  attachStatement?: boolean;
}

/** Details asked when adding another firm (business) to the app. */
export interface NewFirmInput {
  name: string;
  city: string;
  stateCode: string;
  gstin?: string;
  gstRegistration: GstRegistration;
  compositionType?: CompositionType;
}

// ---------------------------------------------------------------------------
// Edit history (audit trail) — Companies (Accounts) Rules, Rule 3(1)
// ---------------------------------------------------------------------------

export type AuditAction =
  | "created"
  | "edited"
  | "cancelled"
  | "converted"
  | "reopened"
  | "restored"
  | "bank-date";

/** One field that changed, in words: { field: "Amount", before: "₹1,000.00", after: "₹1,200.00" }. */
export interface AuditChange {
  field: string;
  before: string;
  after: string;
}

/** One line of the edit log. Entries are only ever added, never changed or removed. */
export interface AuditEntry {
  id: ID;
  voucherId: ID;
  /** Voucher number and type at the time, so the log reads on its own. */
  number: string;
  voucherType: VoucherType;
  action: AuditAction;
  /** ISO date-time */
  at: string;
  userId: ID;
  userName: string;
  changes: AuditChange[];
  note?: string;
  /** Where the change came from; the API sends these only to the owner (doc 37, T55). */
  ipAddress?: string;
  device?: string;
}
