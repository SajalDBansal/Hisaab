import { sql } from "drizzle-orm";
import type { ChequeLayout, OpeningStockLot } from "@repo/core";
import type { BomComponent, CustomFieldValues } from "@repo/core";
import {
  boolean,
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { organization } from "./auth";
import { msmeType } from "./firms";
import { priceLists } from "./catalog";
import { moment, paise, primaryId, quantity, stamps } from "./columns";

export const partyType = pgEnum("party_type", ["customer", "supplier"]);
export const bookScope = pgEnum("book_scope", ["gst", "nongst"]);
export const taxType = pgEnum("tax_type", [
  "taxable",
  "nil",
  "exempt",
  "nongst",
]);
export const ledgerKind = pgEnum("ledger_kind", ["cash", "bank"]);
// Goods carry stock; services (SAC code in hsn) never do (doc 37, T39).
export const itemKind = pgEnum("item_kind", ["goods", "service"]);

const firmId = () =>
  uuid("firm_id")
    .notNull()
    .references(() => organization.id, { onDelete: "restrict" });

export const parties = pgTable(
  "parties",
  {
    id: primaryId(),
    firmId: firmId(),
    name: text("name").notNull(),
    type: partyType("type").notNull(),
    phone: text("phone").notNull().default(""),
    // For emailed bills and reminders (doc 37, T14); null = none.
    email: text("email"),
    // false = never send this party automatic reminders (T64).
    autoReminders: boolean("auto_reminders").notNull().default(true),
    city: text("city").notNull().default(""),
    stateCode: text("state_code").notNull(),
    gstin: text("gstin"),
    creditDays: integer("credit_days").notNull().default(0),
    // 0 = no limit
    creditLimit: paise("credit_limit"),
    // Positive = they owe us, negative = we owe them
    openingBalance: paise("opening_balance"),
    openingGstBalance: bigint("opening_gst_balance", { mode: "number" }),
    openingDate: date("opening_date", { mode: "string" }).notNull(),
    deletedAt: moment("deleted_at"),
    // Custom field values by field key (doc 37, T07); null when none.
    customFields: jsonb("custom_fields").$type<CustomFieldValues>(),
    // Suppliers' MSME class and Udyam number (doc 37, T30); null = not an MSME.
    msmeType: msmeType("msme_type"),
    udyamNumber: text("udyam_number"),
    // Price list for this party's bills (doc 37, T36); null = the firm default.
    priceListId: uuid("price_list_id").references(() => priceLists.id, {
      onDelete: "restrict",
    }),
    ...stamps,
  },
  (t) => [
    // Two live parties can't share a name (ignoring capitals); deleted ones don't count
    uniqueIndex("parties_firm_name_idx")
      .on(t.firmId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
    index("parties_firm_type_idx").on(t.firmId, t.type),
    index("parties_name_trgm_idx").using(
      "gin",
      sql`lower(${t.name}) gin_trgm_ops`,
    ),
    check(
      "parties_credit_check",
      sql`${t.creditDays} >= 0 and ${t.creditLimit} >= 0`,
    ),
    check(
      "parties_opening_gst_check",
      sql`${t.openingGstBalance} between least(0, ${t.openingBalance}) and greatest(0, ${t.openingBalance})`,
    ),
  ],
);

export const items = pgTable(
  "items",
  {
    id: primaryId(),
    firmId: firmId(),
    name: text("name").notNull(),
    code: text("code").notNull().default(""),
    hsn: text("hsn").notNull().default(""),
    groupName: text("group_name").notNull().default(""),
    taxType: taxType("tax_type").notNull().default("taxable"),
    gstRate: integer("gst_rate").notNull().default(0),
    // Quantities are always stored in this base unit
    unit: text("unit").notNull(),
    altUnitName: text("alt_unit_name"),
    altUnitFactor: quantity("alt_unit_factor"),
    purchasePrice: paise("purchase_price"),
    salePrice: paise("sale_price"),
    mrp: paise("mrp"),
    reorderLevel: quantity("reorder_level").notNull().default(0),
    openingStock: quantity("opening_stock").notNull().default(0),
    openingCost: bigint("opening_cost", { mode: "number" }),
    openingBookScope: bookScope("opening_book_scope"),
    openingLots: jsonb("opening_lots").$type<OpeningStockLot[]>(),
    batchNumber: text("batch_number"),
    batchExpiry: date("batch_expiry", { mode: "string" }),
    deletedAt: moment("deleted_at"),
    // Custom field values by field key (doc 37, T07); null when none.
    customFields: jsonb("custom_fields").$type<CustomFieldValues>(),
    // Item master extras (doc 37, T39). reorder_level is the minimum stock level.
    kind: itemKind("kind").notNull().default("goods"),
    notForSale: boolean("not_for_sale").notNull().default(false),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Maximum stock level (doc 37, T37); null = none.
    maxStock: quantity("max_stock"),
    // Item variants (doc 37, T35): a parent's attributes, a variant's parent and values.
    variantAttributes:
      jsonb("variant_attributes").$type<{ name: string; values: string[] }[]>(),
    parentId: uuid("parent_id").references((): AnyPgColumn => items.id, {
      onDelete: "restrict",
    }),
    variantValues:
      jsonb("variant_values").$type<{ name: string; value: string }[]>(),
    // Minimum stock per godown (doc 37, T32): { [godownId | "main"]: qty }.
    godownLevels: jsonb("godown_levels").$type<Record<string, number>>(),
    // Each unit has a serial / IMEI number (doc 37, T33).
    trackSerials: boolean("track_serials").notNull().default(false),
    // Barcode printed on labels and scanned on bills (doc 37, T34).
    barcode: text("barcode"),
    ...stamps,
  },
  (t) => [
    uniqueIndex("items_firm_barcode_idx")
      .on(t.firmId, t.barcode)
      .where(sql`${t.barcode} is not null and ${t.deletedAt} is null`),
    uniqueIndex("items_firm_name_idx")
      .on(t.firmId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex("items_firm_code_idx")
      .on(t.firmId, t.code)
      .where(sql`${t.code} <> '' and ${t.deletedAt} is null`),
    index("items_name_trgm_idx").using(
      "gin",
      sql`lower(${t.name}) gin_trgm_ops`,
    ),
    check("items_gst_rate_check", sql`${t.gstRate} in (0, 5, 18, 40)`),
    check(
      "items_prices_check",
      sql`${t.purchasePrice} >= 0 and ${t.salePrice} >= 0 and ${t.mrp} >= 0`,
    ),
  ],
);

/** Bills of materials (doc 37, T40): one per finished item. */
export const boms = pgTable(
  "boms",
  {
    id: primaryId(),
    firmId: uuid("firm_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "restrict" }),
    outputQty: quantity("output_qty").notNull(),
    components: jsonb("components").$type<BomComponent[]>().notNull(),
    note: text("note"),
    active: boolean("active").notNull().default(true),
    ...stamps,
  },
  (t) => [uniqueIndex("boms_firm_item_idx").on(t.firmId, t.itemId)],
);

/** Units of measure a firm uses (Nos, Kg ...). Items store the unit name. */
export const units = pgTable(
  "units",
  {
    firmId: firmId(),
    name: text("name").notNull(),
    // GST unit quantity code, e.g. KGS
    uqc: text("uqc").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    builtIn: boolean("built_in").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.firmId, t.name] })],
);

/** Cash and bank accounts. */
export const ledgers = pgTable(
  "ledgers",
  {
    id: primaryId(),
    firmId: firmId(),
    name: text("name").notNull(),
    kind: ledgerKind("kind").notNull(),
    shortName: text("short_name").notNull(),
    openingBalance: paise("opening_balance"),
    openingGstBalance: bigint("opening_gst_balance", { mode: "number" }),
    /** Where each field prints on this bank's cheque leaf, in mm (doc 37, T46). */
    chequeLayout: jsonb("cheque_layout").$type<ChequeLayout>(),
    deletedAt: moment("deleted_at"),
    ...stamps,
  },
  (t) => [
    uniqueIndex("ledgers_firm_name_idx")
      .on(t.firmId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
    check(
      "ledgers_opening_gst_check",
      sql`${t.openingGstBalance} between least(0, ${t.openingBalance}) and greatest(0, ${t.openingBalance})`,
    ),
  ],
);

/** Opening balance of other accounts (furniture, loans ...). Capital balances them. */
export const openingAccounts = pgTable(
  "opening_accounts",
  {
    firmId: firmId(),
    // Account key, e.g. "asset:Furniture"
    account: text("account").notNull(),
    // Positive = Dr, negative = Cr
    amount: paise("amount"),
    openingGstAmount: bigint("opening_gst_amount", { mode: "number" }),
  },
  (t) => [
    primaryKey({ columns: [t.firmId, t.account] }),
    check(
      "opening_accounts_gst_check",
      sql`${t.openingGstAmount} between least(0, ${t.amount}) and greatest(0, ${t.amount})`,
    ),
  ],
);

/** User-created non-trade accounts; their postings use the stable account:<id> key. */
export const accounts = pgTable(
  "accounts",
  {
    id: primaryId(),
    firmId: firmId(),
    name: text("name").notNull(),
    group: text("group_name").notNull(),
    openingBalance: paise("opening_balance"),
    openingGstBalance: bigint("opening_gst_balance", { mode: "number" }),
    contactName: text("contact_name").notNull().default(""),
    phone: text("phone").notNull().default(""),
    note: text("note").notNull().default(""),
    ...stamps,
  },
  (t) => [
    uniqueIndex("accounts_firm_name_idx").on(t.firmId, sql`lower(${t.name})`),
    check(
      "accounts_opening_gst_check",
      sql`${t.openingGstBalance} between least(0, ${t.openingBalance}) and greatest(0, ${t.openingBalance})`,
    ),
  ],
);
