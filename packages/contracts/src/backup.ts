import { z } from "zod";
import {
  Id,
  IsoDate,
  IsoDateTime,
  Paise,
  Percentage,
  Quantity,
} from "./common";
import {
  BusinessType,
  CompositionType,
  GstRegistration,
  MsmeType,
  OwnershipType,
} from "./firms";
import {
  BankAccount,
  GstMode,
  ChargeHead,
  InvoiceSettings,
  InvoiceTemplate,
  UpiQr,
} from "./settings";
import {
  RetailDetails,
  ReturnAmounts,
  VoucherSnapshot,
  VoucherType,
} from "./vouchers";
import { LoanDirection, LoanStatus, LoanTerms } from "./loans";
import { ImportApplyResult, ImportKind } from "./imports";
import { ExtendedBackupData, ExtendedBackupRows } from "./backupExtensions";
import { OpeningStockLots } from "./items";
import { ChequeLayout } from "./ledgers";
import { TaxSection as TaxSectionSchema } from "./settings";
import {
  BomComponent,
  InventoryAdjustment,
  JobWork,
  Production,
  StockTransfer,
} from "./inventory";
import { DeliverySnapshot, CommissionSnapshot } from "./associates";
import { RoleRights } from "./roles";
import { DeductionHead, PayHead, PayrollLine, PayrollPayment } from "./payroll";
import {
  CustomFieldDefinition,
  CustomFieldEntity,
  CustomFieldKey,
  CustomFieldValues,
} from "./customFields";

// Version 5 (Phase 0 foundations, doc 37): voucher numbering rules; edit-log IP and
// device; custom field definitions and values; logo and signature; custom roles; credit control,
// business profile and MSME suppliers, firm security (optional).
export const FIRM_EXPORT_VERSION = 5;
export const MAX_FIRM_EXPORT_BYTES = 10 * 1024 * 1024;
export const MAX_FIRM_EXPORT_ROWS = 25_000;
export const RESTORE_UNAVAILABLE =
  "Replacement restore is not supported. Preview this export and confirm restoration into a new firm.";

const Text = z.string().max(20_000);
const Count = z.number().int().nonnegative().safe();
const Scope = z.enum(["gst", "nongst"]).nullable();
const stamps = {
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  version: Count,
};
const firm = { firmId: Id };
const row = { id: Id, ...firm };
const entry = { ...row, voucherId: Id, position: Count };

// Explicit columns prevent a later database migration from leaking auth or operational data.
export const BackupRows = {
  ...ExtendedBackupRows,
  firmProfile: z.strictObject({
    ...firm,
    ...stamps,
    city: Text,
    state: Text,
    stateCode: Text,
    gstin: Text,
    gstRegistration: GstRegistration,
    compositionType: CompositionType.nullable(),
    fyStart: IsoDate,
    address: Text.nullable(),
    phone: Text.nullable(),
    email: Text.nullable(),
    pan: Text.nullable(),
    // Business profile (doc 37, T61); optional in version 5 files made before it.
    ownershipType: OwnershipType.nullable().optional(),
    businessType: BusinessType.nullable().optional(),
    industry: Text.nullable().optional(),
    cin: Text.nullable().optional(),
    tan: Text.nullable().optional(),
    udyamNumber: Text.nullable().optional(),
    msmeType: MsmeType.nullable().optional(),
    iec: Text.nullable().optional(),
    fssai: Text.nullable().optional(),
    drugLicence: Text.nullable().optional(),
    website: Text.nullable().optional(),
  }),
  invoiceSettings: z.strictObject({
    ...firm,
    ...stamps,
    template: InvoiceTemplate,
    terms: Text,
    showBankDetails: z.boolean(),
    bankLedgerId: Id.nullable(),
    bankAccount: BankAccount.strict().nullable(),
    prefixes: InvoiceSettings.shape.prefixes,
    billOfSupplyPrefix: Text,
    numbering: InvoiceSettings.shape.numbering,
    chargeHeads: z.array(ChargeHead).max(30).default([]),
    // Retail bills and the UPI QR (doc 37, T02, T18); older version 5 files have none.
    retailPrefix: Text.optional(),
    retailPaper: z.enum(["58", "80"]).optional(),
    upiQr: UpiQr.strict().nullable().optional(),
  }),
  firmBranding: z.strictObject({
    ...firm,
    ...stamps,
    // data:image URIs, up to about 150 KB each (doc 37, T16)
    logo: z.string().max(200_000).nullable(),
    signature: z.string().max(200_000).nullable(),
  }),
  // Optional modules (doc 37, Phase 3): { godowns: true, ... }
  firmFeatures: z.strictObject({
    ...firm,
    ...stamps,
    features: z.record(z.string(), z.boolean()),
  }),
  // TDS and TCS sections master (doc 37, T29)
  firmTaxSections: z.strictObject({
    ...firm,
    ...stamps,
    sections: z.array(TaxSectionSchema),
  }),
  // Credit control (doc 37, T11)
  salesControls: z.strictObject({
    ...firm,
    ...stamps,
    overdueSales: z.enum(["off", "warn", "block"]),
    // Stock control (doc 37, T37); files made before it have none.
    stockPolicy: z.enum(["warn", "block"]).default("warn"),
    // Challan stock (doc 37, T04); files made before it have none.
    challanStock: z.boolean().default(true),
  }),
  // Firm security (doc 37, T58)
  firmSecurity: z.strictObject({
    ...firm,
    ...stamps,
    requireTwoFactor: z.boolean(),
  }),
  reminderSettings: z.strictObject({
    ...firm,
    ...stamps,
    enabled: z.boolean(),
    daysBefore: Count,
    onDueDate: z.boolean(),
    repeatEvery: Count,
    minAmount: Paise,
    // Email channel (doc 37, T64); older version 5 files have none (off).
    emailEnabled: z.boolean().optional(),
    attachStatement: z.boolean().optional(),
  }),
  parties: z.strictObject({
    ...row,
    ...stamps,
    name: Text,
    type: z.enum(["customer", "supplier"]),
    phone: Text,
    city: Text,
    stateCode: Text,
    gstin: Text.nullable(),
    creditDays: Count,
    creditLimit: Paise,
    openingBalance: Paise,
    openingGstBalance: Paise.nullable(),
    openingDate: IsoDate,
    deletedAt: IsoDateTime.nullable(),
    customFields: CustomFieldValues.nullable(),
    // MSME suppliers (doc 37, T30); optional in version 5 files made before it.
    msmeType: MsmeType.nullable().optional(),
    udyamNumber: Text.nullable().optional(),
    // Price list (doc 37, T36); older version 5 files have none.
    priceListId: Id.nullable().optional(),
    // Email and reminder opt-out (doc 37, T14/T64); older files have none.
    email: Text.nullable().optional(),
    autoReminders: z.boolean().optional(),
  }),
  items: z.strictObject({
    ...row,
    ...stamps,
    name: Text,
    code: Text,
    hsn: Text,
    groupName: Text,
    taxType: z.enum(["taxable", "nil", "exempt", "nongst"]),
    gstRate: Count,
    unit: Text,
    altUnitName: Text.nullable(),
    altUnitFactor: Quantity.nullable(),
    purchasePrice: Paise,
    salePrice: Paise,
    mrp: Paise,
    reorderLevel: Quantity,
    openingStock: Quantity,
    openingCost: Paise.nullable(),
    openingBookScope: Scope,
    openingLots: OpeningStockLots.nullable(),
    batchNumber: Text.nullable(),
    batchExpiry: IsoDate.nullable(),
    deletedAt: IsoDateTime.nullable(),
    customFields: CustomFieldValues.nullable(),
    // Item master extras and maximum stock (doc 37, T37/T39); older files have none.
    kind: z.enum(["goods", "service"]).default("goods"),
    notForSale: z.boolean().default(false),
    tags: z.array(Text).max(10).default([]),
    maxStock: Quantity.nullable().default(null),
    // Item variants (doc 37, T35); older version 5 files have none.
    parentId: Id.nullable().optional(),
    variantAttributes: z
      .array(z.strictObject({ name: Text, values: z.array(Text).max(20) }))
      .max(3)
      .nullable()
      .optional(),
    variantValues: z
      .array(z.strictObject({ name: Text, value: Text }))
      .max(3)
      .nullable()
      .optional(),
    // Minimum stock per godown (doc 37, T32); older version 5 files have none.
    godownLevels: z.record(Text, Quantity).nullable().optional(),
    // Serial numbers (doc 37, T33); older files have none.
    trackSerials: z.boolean().default(false),
    // Barcode (doc 37, T34); older version 5 files have none.
    barcode: Text.nullable().optional(),
  }),
  // Payroll (doc 37, T48): employees and monthly runs.
  employees: z.strictObject({
    ...row,
    ...stamps,
    name: Text,
    code: Text.nullable(),
    designation: Text.nullable(),
    phone: Text.nullable(),
    pan: Text.nullable(),
    joiningDate: IsoDate,
    leavingDate: IsoDate.nullable(),
    bankName: Text.nullable(),
    bankAccount: Text.nullable(),
    ifsc: Text.nullable(),
    active: z.boolean(),
    earnings: z.array(PayHead),
    deductions: z.array(DeductionHead),
  }),
  payrollRuns: z.strictObject({
    ...row,
    ...stamps,
    month: Text,
    date: IsoDate,
    status: z.enum(["draft", "posted", "cancelled"]),
    note: Text.nullable(),
    lines: z.array(PayrollLine),
    payments: z.array(PayrollPayment),
    gross: Paise,
    deductions: Paise,
    net: Paise,
    journalId: Id.nullable(),
    cancelReason: Text.nullable(),
    postedAt: IsoDateTime.nullable(),
    cancelledAt: IsoDateTime.nullable(),
  }),
  // Godowns (doc 37, T32); the main godown is built in and never stored.
  godowns: z.strictObject({
    ...row,
    ...stamps,
    name: Text,
    address: Text.nullable(),
    active: z.boolean(),
  }),
  // Bills of materials (doc 37, T40).
  boms: z.strictObject({
    ...row,
    ...stamps,
    itemId: Id,
    outputQty: Quantity,
    components: z.array(BomComponent.strict()),
    note: Text.nullable(),
    active: z.boolean(),
  }),
  units: z.strictObject({
    ...firm,
    name: Text,
    uqc: Text,
    enabled: z.boolean(),
    builtIn: z.boolean(),
  }),
  ledgers: z.strictObject({
    ...row,
    ...stamps,
    name: Text,
    kind: z.enum(["cash", "bank"]),
    shortName: Text,
    openingBalance: Paise,
    openingGstBalance: Paise.nullable(),
    // Cheque layout (doc 37, T46); older exports have none.
    chequeLayout: ChequeLayout.nullable().optional(),
    deletedAt: IsoDateTime.nullable(),
  }),
  openingAccounts: z.strictObject({
    ...firm,
    account: Text,
    amount: Paise,
    openingGstAmount: Paise.nullable(),
  }),
  accounts: z.strictObject({
    ...row,
    ...stamps,
    name: Text,
    group: Text,
    openingBalance: Paise,
    openingGstBalance: Paise.nullable(),
    contactName: Text,
    phone: Text,
    note: Text,
  }),
  voucherCounters: z.strictObject({
    ...firm,
    type: VoucherType,
    series: Text,
    financialYear: Text,
    lastNumber: Count,
  }),
  vouchers: z.strictObject({
    ...row,
    ...stamps,
    type: VoucherType,
    number: Text,
    date: IsoDate,
    status: z.enum(["draft", "posted", "cancelled"]),
    partyId: Id.nullable(),
    amount: Paise,
    narration: Text.nullable(),
    snapshot: VoucherSnapshot.strict().nullable(),
    interState: z.boolean().nullable(),
    dueDate: IsoDate.nullable(),
    supplierInvoiceNo: Text.nullable(),
    docType: z.enum(["tax-invoice", "bill-of-supply", "invoice"]).nullable(),
    taxMode: GstMode.nullable(),
    bookScope: Scope,
    againstId: Id.nullable(),
    noteReason: Text.nullable(),
    cancelReason: Text.nullable(),
    cancelledAt: IsoDateTime.nullable(),
    editedAt: IsoDateTime.nullable(),
    validUntil: IsoDate.nullable(),
    sourceId: Id.nullable(),
    convertedToId: Id.nullable(),
    mode: z.enum(["cash", "upi", "bank", "cheque", "card"]).nullable(),
    ledgerId: Id.nullable(),
    toLedgerId: Id.nullable(),
    reference: Text.nullable(),
    expenseHead: Text.nullable(),
    clearedOn: IsoDate.nullable(),
    bankClearings: z.record(Id, IsoDate).nullable(),
    tdsSection: Text.nullable(),
    tdsRate: Percentage.nullable(),
    tdsAmount: Paise,
    // TCS on sales (doc 37, T28); older exports have none.
    tcsSection: Text.nullable().optional(),
    tcsRate: Percentage.nullable().optional(),
    tcsAmount: Paise.optional(),
    createdBy: Id.nullable(),
    inventoryAdjustment: InventoryAdjustment.nullable(),
    delivery: DeliverySnapshot.strict().nullable(),
    commission: CommissionSnapshot.strict().nullable(),
    customFields: CustomFieldValues.nullable(),
    // Subtotal discount (doc 37, T09); older version 5 files have none.
    billDiscountPercent: Percentage.nullable().default(null),
    billDiscountAmount: Paise.default(0),
    // Retail bills' buyer details (doc 37, T02); older version 5 files have none.
    retail: RetailDetails.strict().nullable().optional(),
    // Delivery challans (doc 37, T04); older files have none.
    challanType: z
      .enum(["supply", "approval", "job-work", "branch-transfer", "other"])
      .nullable()
      .default(null),
    challanStock: z.boolean().nullable().default(null),
    // Salesperson (doc 37, T10); older version 5 files have none.
    salespersonId: Id.nullable().optional(),
    // Stock transfers between godowns (doc 37, T32); older files have none.
    stockTransfer: StockTransfer.strict().nullable().optional(),
    // Production (doc 37, T40); older files have none.
    production: Production.strict().nullable().optional(),
    // Job work (doc 37, T41); older files have none.
    jobWork: JobWork.strict().nullable().optional(),
  }),
  voucherLines: z.strictObject({
    ...entry,
    itemId: Id,
    qty: Quantity,
    rate: Paise,
    perUnit: Text.nullable(),
    perFactor: Quantity.nullable(),
    discountPercent: Percentage.nullable(),
    discountAmount: Paise,
    billDiscount: Paise.default(0),
    gstRate: Count,
    taxType: z.enum(["taxable", "nil", "exempt", "nongst"]).nullable(),
    sourceLine: Count.nullable(),
    returnAmounts: ReturnAmounts.strict().nullable().default(null),
    stockLotId: Text.nullable(),
    stockCost: Paise.nullable(),
    bookScope: Scope,
    // Exports made before exact line maths existed omit this; those lines keep float totals.
    exactMath: z.boolean().default(false),
    // Purchase batch and expiry (doc 37, T38); older files have none.
    batchNumber: Text.nullable().default(null),
    expiryDate: IsoDate.nullable().default(null),
    // Godown of the line (doc 37, T32); older files have none.
    godownId: Id.nullable().optional(),
    // Serial numbers on the line (doc 37, T33); older files have none.
    serials: z.array(Text).nullable().optional(),
  }),
  voucherCharges: z.strictObject({
    ...entry,
    name: Text,
    amount: Paise,
    gstRate: Count,
    // Charge heads (doc 37, T09); older version 5 files have none.
    headId: Text.nullable().default(null),
    taxType: z
      .enum(["taxable", "nil", "exempt", "nongst"])
      .nullable()
      .default(null),
    sac: Text.nullable().default(null),
    account: Text.nullable().default(null),
  }),
  journalLines: z.strictObject({
    ...entry,
    account: Text,
    name: Text,
    debit: Paise,
    credit: Paise,
  }),
  allocations: z.strictObject({
    ...row,
    voucherId: Id,
    billId: Id.nullable(),
    openingPartyId: Id.nullable(),
    openingBillId: Id.nullable(),
    amount: Paise,
  }),
  postings: z.strictObject({
    ...entry,
    account: Text,
    ledgerName: Text,
    debit: Paise,
    credit: Paise,
    date: IsoDate,
  }),
  stockMovements: z.strictObject({
    ...row,
    voucherId: Id,
    itemId: Id,
    date: IsoDate,
    qty: Quantity,
  }),
  documents: z.strictObject({
    ...row,
    ...stamps,
    name: Text,
    kind: z.enum(["bill", "receipt", "certificate", "agreement", "other"]),
    sizeBytes: Count,
    s3Key: Text.nullable(),
    thumbnailKey: Text.nullable(),
    contentType: Text.nullable(),
    readyAt: IsoDateTime.nullable(),
    folder: Text,
    accountKey: Text.nullable(),
    partyId: Id.nullable(),
    voucherId: Id.nullable(),
    note: Text.nullable(),
    uploadedOn: IsoDate,
    deletedAt: IsoDateTime.nullable(),
  }),
  remindersSent: z.strictObject({ ...firm, partyId: Id, sentOn: IsoDate }),
  auditLog: z.strictObject({
    ...row,
    voucherId: Id,
    number: Text,
    voucherType: VoucherType,
    action: z.enum([
      "created",
      "edited",
      "cancelled",
      "converted",
      "reopened",
      "restored",
      "bank-date",
    ]),
    at: IsoDateTime,
    userId: Id,
    userName: Text,
    changes: z.array(
      z.strictObject({ field: Text, before: Text, after: Text }),
    ),
    note: Text.nullable(),
    ipAddress: Text.nullable(),
    device: Text.nullable(),
  }),
  // Recurring entries and approvals (doc 37, T03/T06); files made before them have none.
  approvalControls: z.strictObject({
    ...firm,
    ...stamps,
    types: z.array(VoucherType).max(20),
  }),
  recurringSchedules: z.strictObject({
    ...row,
    ...stamps,
    name: Text,
    voucherType: VoucherType,
    template: z.record(z.string(), z.unknown()),
    frequency: z.enum(["daily", "weekly", "monthly", "quarterly", "yearly"]),
    interval: Count,
    startDate: IsoDate,
    endDate: IsoDate.nullable(),
    maxCount: Count.nullable(),
    generatedCount: Count,
    nextDate: IsoDate.nullable(),
    active: z.boolean(),
    lastSkippedOn: IsoDate.nullable(),
    sourceVoucherId: Id.nullable(),
    createdBy: Id,
    createdByName: Text,
  }),
  pendingEntries: z.strictObject({
    ...row,
    ...stamps,
    voucherType: VoucherType,
    status: z.enum(["draft", "submitted", "rejected", "posted", "discarded"]),
    source: z.enum(["recurring", "approval"]),
    scheduleId: Id.nullable(),
    dueDate: IsoDate.nullable(),
    date: IsoDate,
    partyId: Id.nullable(),
    amount: Paise,
    input: z.record(z.string(), z.unknown()),
    note: Text.nullable(),
    createdBy: Id.nullable(),
    createdByName: Text,
    submittedBy: Id.nullable(),
    submittedByName: Text.nullable(),
    submittedAt: IsoDateTime.nullable(),
    reviewedBy: Id.nullable(),
    reviewedByName: Text.nullable(),
    reviewedAt: IsoDateTime.nullable(),
    rejectReason: Text.nullable(),
    voucherId: Id.nullable(),
    history: z.array(z.record(z.string(), z.unknown())).max(200),
  }),
  customRoles: z.strictObject({
    ...row,
    ...stamps,
    name: Text,
    description: Text,
    rights: RoleRights,
  }),
  // Salespersons (doc 37, T10). The linked login is not carried into a restored firm.
  salespersons: z.strictObject({
    ...row,
    ...stamps,
    name: Text,
    userId: Id.nullable(),
    phone: Text,
    active: z.boolean(),
  }),
  // Price lists (doc 37, T36).
  priceLists: z.strictObject({
    ...row,
    ...stamps,
    name: Text,
    side: z.enum(["sale", "purchase"]),
    mode: z.enum(["percent", "rates"]),
    percent: z.number().min(-100).max(1000).nullable(),
    rates: z
      .array(
        z.strictObject({
          itemId: Id,
          rate: Paise,
          unit: Text.optional(),
        }),
      )
      .max(5000),
    isDefault: z.boolean(),
    active: z.boolean(),
  }),
  customFields: z.strictObject({
    ...row,
    ...stamps,
    key: CustomFieldKey,
    entity: CustomFieldEntity,
    definition: CustomFieldDefinition,
    position: Count,
  }),
  bookControls: z.strictObject({
    ...firm,
    closedThrough: IsoDate.nullable(),
    openingApprovedAt: IsoDateTime.nullable(),
    openingApprovedBy: Text.nullable(),
    version: Count,
  }),
  bookControlEvents: z.strictObject({
    ...row,
    action: Text,
    reason: Text,
    userId: Id,
    userName: Text,
    at: IsoDateTime,
    // Historical control snapshots are retained verbatim, never executed or imported.
    before: z.json(),
    after: z.json(),
  }),
  loans: z.strictObject({
    ...row,
    ...stamps,
    accountId: Id,
    direction: LoanDirection,
    name: Text,
    counterparty: Text,
    agreementReference: Text,
    note: Text,
    terms: LoanTerms.strict(),
    maturityDate: IsoDate,
    status: LoanStatus,
  }),
  loanRepaymentReferences: z.strictObject({
    ...row,
    loanId: Id,
    voucherId: Id,
    voucherVersion: Count,
    voucherNumber: Text,
    voucherDate: IsoDate,
    installmentNumber: Count,
    principalConfirmed: z.literal(true),
    principal: Paise,
    interest: Paise,
    note: Text,
    createdAt: IsoDateTime,
    removedAt: IsoDateTime.nullable(),
  }),
  loanEvents: z.strictObject({
    ...row,
    loanId: Id,
    action: z.enum([
      "created",
      "updated",
      "reference-added",
      "reference-removed",
    ]),
    reason: Text,
    userId: Id,
    userName: Text,
    at: IsoDateTime,
    before: z.json(),
    after: z.json(),
  }),
  masterImportBatches: z.strictObject({
    ...row,
    userId: Id,
    requestKey: Id,
    fileHash: z.string().regex(/^[a-f0-9]{64}$/),
    kind: ImportKind,
    result: ImportApplyResult.strict(),
    appliedAt: IsoDateTime,
  }),
};

const rows = <T extends z.ZodType>(schema: T) =>
  z.array(schema).max(MAX_FIRM_EXPORT_ROWS);
export const FirmExportData = z.strictObject({
  ...ExtendedBackupData,
  organization: z.strictObject({ id: Id, name: Text, createdAt: IsoDateTime }),
  firmProfile: BackupRows.firmProfile,
  invoiceSettings: BackupRows.invoiceSettings,
  reminderSettings: BackupRows.reminderSettings,
  firmBranding: BackupRows.firmBranding.nullable(),
  // Optional: version 5 files made before credit control have none (default "warn").
  salesControls: BackupRows.salesControls.nullable().optional(),
  // Optional: version 5 files made before Features have none (all modules off).
  firmFeatures: BackupRows.firmFeatures.nullable().optional(),
  // Optional: files made before the tax sections master have none (common sections).
  firmTaxSections: BackupRows.firmTaxSections.nullable().optional(),
  // Optional: version 5 files made before firm security have none (nothing required).
  firmSecurity: BackupRows.firmSecurity.nullable().optional(),
  parties: rows(BackupRows.parties),
  items: rows(BackupRows.items),
  units: rows(BackupRows.units),
  ledgers: rows(BackupRows.ledgers),
  openingAccounts: rows(BackupRows.openingAccounts),
  accounts: rows(BackupRows.accounts),
  voucherCounters: rows(BackupRows.voucherCounters),
  vouchers: rows(BackupRows.vouchers),
  voucherLines: rows(BackupRows.voucherLines),
  voucherCharges: rows(BackupRows.voucherCharges),
  journalLines: rows(BackupRows.journalLines),
  allocations: rows(BackupRows.allocations),
  postings: rows(BackupRows.postings),
  stockMovements: rows(BackupRows.stockMovements),
  documents: rows(BackupRows.documents),
  remindersSent: rows(BackupRows.remindersSent),
  auditLog: rows(BackupRows.auditLog),
  bookControls: BackupRows.bookControls.nullable(),
  bookControlEvents: rows(BackupRows.bookControlEvents),
  loans: rows(BackupRows.loans),
  loanRepaymentReferences: rows(BackupRows.loanRepaymentReferences),
  loanEvents: rows(BackupRows.loanEvents),
  masterImportBatches: rows(BackupRows.masterImportBatches),
  customFields: rows(BackupRows.customFields),
  customRoles: rows(BackupRows.customRoles),
  // Optional: version 5 files made before recurring entries and approvals have none.
  approvalControls: BackupRows.approvalControls.nullable().optional(),
  recurringSchedules: rows(BackupRows.recurringSchedules).optional(),
  pendingEntries: rows(BackupRows.pendingEntries).optional(),
  // Optional: version 5 files made before salespersons have none.
  salespersons: rows(BackupRows.salespersons).optional(),
  // Optional: version 5 files made before price lists have none.
  priceLists: rows(BackupRows.priceLists).optional(),
  // Optional: version 5 files made before godowns have none (doc 37, T32).
  godowns: rows(BackupRows.godowns).optional(),
  // Optional: version 5 files made before payroll have none (doc 37, T48).
  employees: rows(BackupRows.employees).optional(),
  payrollRuns: rows(BackupRows.payrollRuns).optional(),
  // Optional: version 5 files made before manufacturing have none (doc 37, T40).
  boms: rows(BackupRows.boms).optional(),
});
export type FirmExportData = z.infer<typeof FirmExportData>;

export const AttachmentManifest = z.strictObject({
  coverage: z.literal("metadata-only"),
  binariesIncluded: z.literal(false),
  offsiteRecoveryVerified: z.literal(false),
  objects: rows(
    z.strictObject({
      documentId: Id,
      state: z.enum(["ready", "pending", "deleted"]),
      originalKey: Text.nullable(),
      thumbnailKey: Text.nullable(),
      sizeBytes: Count,
      contentType: Text.nullable(),
      availability: z.literal("not-checked"),
    }),
  ),
});

export const FirmExportPayload = z.strictObject({
  app: z.literal("hisaab"),
  kind: z.literal("firm-books-export"),
  version: z.literal(FIRM_EXPORT_VERSION),
  savedAt: IsoDateTime,
  sourceFirmId: Id,
  data: FirmExportData,
  attachments: AttachmentManifest,
});
export type FirmExportPayload = z.infer<typeof FirmExportPayload>;

export const FirmExportFile = z.strictObject({
  payload: FirmExportPayload,
  integrity: z.strictObject({
    algorithm: z.literal("sha256"),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
  }),
});
export type FirmExportFile = z.infer<typeof FirmExportFile>;

// Older files are checked against their exact original schema before a lossless upgrade.
const invoiceSettingsV4 = BackupRows.invoiceSettings.omit({ numbering: true });
const firmProfileV4 = BackupRows.firmProfile.omit({
  ownershipType: true,
  businessType: true,
  industry: true,
  cin: true,
  tan: true,
  udyamNumber: true,
  msmeType: true,
  iec: true,
  fssai: true,
  drugLicence: true,
  website: true,
});
const partiesV4 = BackupRows.parties.omit({
  customFields: true,
  msmeType: true,
  udyamNumber: true,
});
const LegacyDataV4 = FirmExportData.extend({
  firmProfile: firmProfileV4,
  invoiceSettings: invoiceSettingsV4,
  auditLog: rows(BackupRows.auditLog.omit({ ipAddress: true, device: true })),
  parties: rows(partiesV4),
  items: rows(BackupRows.items.omit({ customFields: true })),
  vouchers: rows(BackupRows.vouchers.omit({ customFields: true })),
}).omit({
  customFields: true,
  firmBranding: true,
  customRoles: true,
  salesControls: true,
  firmFeatures: true,
  firmTaxSections: true,
  firmSecurity: true,
  approvalControls: true,
  recurringSchedules: true,
  pendingEntries: true,
});
export const LegacyFirmExportFileV4 = FirmExportFile.extend({
  payload: FirmExportPayload.extend({
    version: z.literal(4),
    data: LegacyDataV4,
  }),
});

const LegacyDataV3 = LegacyDataV4.omit({
  settlementEntries: true,
  settlementAllocations: true,
  creditApprovals: true,
  creditApprovalUses: true,
  orderSourceLines: true,
  orderFulfillments: true,
  orderFulfillmentLines: true,
  associates: true,
  associateFields: true,
  associateRules: true,
  deliveryAssignments: true,
  commissionAccruals: true,
  associatePayouts: true,
  commissionPayoutAllocations: true,
  associateJournals: true,
  commissionEntries: true,
  associateEvents: true,
  importedOpeningBalances: true,
  openingBills: true,
}).extend({
  items: rows(BackupRows.items.omit({ openingLots: true })),
  vouchers: rows(
    BackupRows.vouchers.omit({
      inventoryAdjustment: true,
      delivery: true,
      commission: true,
    }),
  ),
  allocations: rows(BackupRows.allocations.omit({ openingBillId: true })),
});
export const LegacyFirmExportFileV3 = FirmExportFile.extend({
  payload: FirmExportPayload.extend({
    version: z.literal(3),
    data: LegacyDataV3,
  }),
});
export const LegacyFirmExportFileV2 = FirmExportFile.extend({
  payload: FirmExportPayload.extend({
    version: z.literal(2),
    data: LegacyDataV3.omit({
      loans: true,
      loanRepaymentReferences: true,
      loanEvents: true,
      masterImportBatches: true,
    }).extend({
      parties: rows(BackupRows.parties.omit({ openingGstBalance: true })),
      ledgers: rows(BackupRows.ledgers.omit({ openingGstBalance: true })),
      accounts: rows(BackupRows.accounts.omit({ openingGstBalance: true })),
      openingAccounts: rows(
        BackupRows.openingAccounts.omit({ openingGstAmount: true }),
      ),
    }),
  }),
});

export const BackupCounts = z.strictObject({
  parties: Count,
  items: Count,
  vouchers: Count,
  documents: Count,
});
export const BackupStatusView = z.strictObject({
  firmName: Text,
  counts: BackupCounts,
  coverage: z.literal("books-and-attachment-metadata"),
  restoreAvailable: z.literal(true),
  automaticBackupAvailable: z.literal(false),
  maxExportBytes: Count,
  maxExportRows: Count,
});
export const BackupExportResponse = z.strictObject({
  fileName: z.string().regex(/^Hisaab_[A-Za-z0-9_]+_\d{4}-\d{2}-\d{2}\.json$/),
  text: z.string().max(MAX_FIRM_EXPORT_BYTES),
});
export const BackupInspectInput = z.strictObject({
  text: z.string().min(1).max(MAX_FIRM_EXPORT_BYTES),
});
export const BackupInspection = z.strictObject({
  firmName: Text,
  savedAt: IsoDateTime,
  counts: BackupCounts,
  version: z.literal(FIRM_EXPORT_VERSION),
  sourceFirmId: Id,
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  restoreAvailable: z.literal(true),
  attachments: z.literal("metadata-only"),
  warnings: z.array(z.string()),
});
export type BackupInspection = z.infer<typeof BackupInspection>;

export const BackupRestorePreviewInput = BackupInspectInput.extend({
  name: z.string().trim().min(1).max(200),
});
export const BackupRestorePreview = BackupInspection.extend({
  previewId: Id,
  newFirmName: z.string(),
  expiresAt: IsoDateTime,
  missingAttachments: Count,
});
export const BackupRestoreInput = BackupInspectInput.extend({
  previewId: Id,
  confirmNewFirm: z.literal(true),
  acknowledgeMissingAttachments: z.literal(true),
});
export const BackupRestoreResult = z.strictObject({
  firmId: Id,
  firmName: z.string(),
  sourceFirmId: Id,
  savedAt: IsoDateTime,
  restoredAt: IsoDateTime,
  counts: BackupCounts,
  missingAttachments: Count,
  remindersEnabled: z.literal(false),
  originEventId: Id,
});
export const BackupRecoveryStatus = z.strictObject({
  sourceFirmId: Id.nullable(),
  restoredAt: IsoDateTime.nullable(),
  missingAttachments: Count,
});
export type BackupRestorePreviewInput = z.infer<
  typeof BackupRestorePreviewInput
>;
export type BackupRestorePreview = z.infer<typeof BackupRestorePreview>;
export type BackupRestoreInput = z.infer<typeof BackupRestoreInput>;
export type BackupRestoreResult = z.infer<typeof BackupRestoreResult>;
export type BackupRecoveryStatus = z.infer<typeof BackupRecoveryStatus>;
