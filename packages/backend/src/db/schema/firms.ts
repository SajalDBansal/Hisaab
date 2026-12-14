import type { TaxSection } from "@repo/core";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./auth";
import { paise, stamps } from "./columns";
import type { RoleRights } from "@repo/core";

export const gstRegistration = pgEnum("gst_registration", [
  "regular",
  "composition",
  "unregistered",
]);
export const compositionType = pgEnum("composition_type", [
  "trader",
  "restaurant",
  "services",
]);
export const invoiceTemplate = pgEnum("invoice_template", [
  "classic",
  "modern",
  "compact",
]);

// Business profile and MSME (doc 37, T61 and T30).
export const msmeType = pgEnum("msme_type", ["micro", "small", "medium"]);
export const ownershipType = pgEnum("ownership_type", [
  "proprietorship",
  "partnership",
  "llp",
  "private-limited",
  "public-limited",
  "one-person-company",
  "huf",
  "trust-society",
  "other",
]);
export const businessType = pgEnum("business_type", [
  "retail",
  "wholesale",
  "distribution",
  "manufacturing",
  "services",
  "other",
]);

const firmKey = () =>
  uuid("firm_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "restrict" });

/** The business details. One row per firm (organization). */
export const firmProfile = pgTable("firm_profile", {
  firmId: firmKey(),
  city: text("city").notNull().default(""),
  state: text("state").notNull(),
  stateCode: text("state_code").notNull(),
  gstin: text("gstin").notNull().default(""),
  gstRegistration: gstRegistration("gst_registration").notNull(),
  compositionType: compositionType("composition_type"),
  // First day of the current financial year, e.g. 2026-04-01
  fyStart: date("fy_start", { mode: "string" }).notNull(),
  address: text("address"),
  phone: text("phone"),
  email: text("email"),
  pan: text("pan"),
  // Optional statutory details (doc 37, T61); null when not given.
  ownershipType: ownershipType("ownership_type"),
  businessType: businessType("business_type"),
  industry: text("industry"),
  cin: text("cin"),
  tan: text("tan"),
  udyamNumber: text("udyam_number"),
  msmeType: msmeType("msme_type"),
  iec: text("iec"),
  fssai: text("fssai"),
  drugLicence: text("drug_licence"),
  website: text("website"),
  ...stamps,
});

export const invoiceSettings = pgTable("invoice_settings", {
  firmId: firmKey(),
  template: invoiceTemplate("template").notNull().default("classic"),
  terms: text("terms").notNull().default(""),
  showBankDetails: boolean("show_bank_details").notNull().default(false),
  bankLedgerId: uuid("bank_ledger_id"),
  // { accountName, accountNumber, ifsc, upiId? }
  bankAccount: jsonb("bank_account"),
  // Voucher type -> prefix, e.g. { "sale": "SI" }
  prefixes: jsonb("prefixes").notNull(),
  billOfSupplyPrefix: text("bill_of_supply_prefix").notNull().default("BS"),
  // Voucher type -> { start, digits, showYear }; missing types use the default format.
  numbering: jsonb("numbering").notNull().default({}),
  // Charge heads picked on bills (doc 37, T09): [{ id, name, taxType, gstRate, ... }]
  chargeHeads: jsonb("charge_heads").notNull().default([]),
  // Retail bills (doc 37, T02): own number series and thermal roll width.
  retailPrefix: text("retail_prefix").notNull().default("RI"),
  retailPaper: text("retail_paper")
    .$type<"58" | "80">()
    .notNull()
    .default("80"),
  // UPI QR on sale bills (doc 37, T18): { upiId, payeeName }; null = off.
  upiQr: jsonb("upi_qr").$type<{ upiId: string; payeeName: string }>(),
  ...stamps,
});

export const reminderSettings = pgTable("reminder_settings", {
  firmId: firmKey(),
  enabled: boolean("enabled").notNull().default(true),
  daysBefore: integer("days_before").notNull().default(3),
  onDueDate: boolean("on_due_date").notNull().default(true),
  repeatEvery: integer("repeat_every").notNull().default(7),
  minAmount: paise("min_amount"),
  // Email channel (doc 37, T64): the worker emails due reminders itself.
  emailEnabled: boolean("email_enabled").notNull().default(false),
  attachStatement: boolean("attach_statement").notNull().default(false),
  ...stamps,
});

// Logo and signature images for documents (doc 37, T16). Kept apart from
// invoice_settings so they are not copied into every voucher's frozen snapshot.
export const firmBranding = pgTable("firm_branding", {
  firmId: firmKey(),
  // data:image/png|jpeg;base64,… (up to about 150 KB each), or null
  logo: text("logo"),
  signature: text("signature"),
  ...stamps,
});

// Credit control for sales (doc 37, T11). The credit limit itself is on each
// party; this holds what overdue bills do to a new sale: off, warn or block.
export const overdueSalesPolicy = pgEnum("overdue_sales_policy", [
  "off",
  "warn",
  "block",
]);
// Stock control (doc 37, T37): what the minimum stock level does to a new sale.
export const stockPolicy = pgEnum("stock_policy", ["warn", "block"]);
export const salesControls = pgTable("sales_controls", {
  firmId: firmKey(),
  overdueSales: overdueSalesPolicy("overdue_sales").notNull().default("warn"),
  stockPolicy: stockPolicy("stock_policy").notNull().default("warn"),
  // Delivery challans move stock (doc 37, T04); each challan stores what it did.
  challanStock: boolean("challan_stock").notNull().default(true),
  ...stamps,
});

// Optional modules (doc 37, Phase 3): { godowns: true, ... }. A JSON object so a
// new module needs no migration; missing keys are off.
export const firmFeatures = pgTable("firm_features", {
  firmId: firmKey(),
  features: jsonb("features")
    .$type<Record<string, boolean>>()
    .notNull()
    .default({}),
  ...stamps,
});

// TDS and TCS sections master (doc 37, T29): the firm's list as one JSON array;
// without a row the common sections apply.
export const firmTaxSections = pgTable("firm_tax_sections", {
  firmId: firmKey(),
  sections: jsonb("sections").$type<TaxSection[]>().notNull().default([]),
  ...stamps,
});

// Firm security (doc 37, T58): the owner can require two-factor sign-in from
// every member. Without a row nothing is required.
export const firmSecurity = pgTable("firm_security", {
  firmId: firmKey(),
  requireTwoFactor: boolean("require_two_factor").notNull().default(false),
  ...stamps,
});

// Custom roles (doc 37, T57). A member's `role` holds "r_<id>" for these; the
// built-in roles stay fixed in code. Rights: { permissions, vouchers, flags }.
export const customRoles = pgTable(
  "custom_roles",
  {
    id: uuid("id").primaryKey(),
    firmId: uuid("firm_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    rights: jsonb("rights").$type<RoleRights>().notNull(),
    ...stamps,
  },
  (t) => [index("custom_roles_firm_idx").on(t.firmId)],
);
