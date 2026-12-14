// Public entry of @repo/core. Apps import everything from "@repo/core".

export * from "./types";
export * from "./money";
export * from "./dates";
export * from "./reporting";
export * from "./accounting";
export * from "./accounting/stockLots";
export * from "./paging";
export * from "./replica";
export * from "./listPages";
export * from "./accounting/tradeRates";
export * from "./accounting/creditControl";
export * from "./accounting/recurring";
export * from "./accounting/saleMargin";
export * from "./accounting/stockPolicy";
export * from "./accounting/challans";
export * from "./accounting/refunds";
export * from "./accounting/bookScope";
export * from "./validation";
export * from "./permissions";
export * from "./roles";
export * from "./states";
export * from "./units";
export * from "./customFields";
export * from "./businessProfile";
export * from "./catalog";
export * from "./priceLists";
export * from "./variants";
export * from "./imports";

// Data services — the only way apps should read or write data.
export { API_BASE_URL, resetDb, setReplicaBooks } from "./services/client";
export { firmService, type FirmWithYear } from "./services/firmService";
export {
  partyService,
  type PartyListRow,
  type PartyDetail,
} from "./services/partyService";
export {
  itemService,
  type ItemListRow,
  type ItemDetail,
  type ItemParties,
} from "./services/itemService";
export {
  ledgerService,
  type LedgerWithBalance,
} from "./services/ledgerService";
export {
  voucherService,
  type InvoiceRow,
  allowedDates,
  type CancelledEntry,
  type OrderRow,
  type ReturnableBill,
  type VoucherDetail,
  type VoucherFilters,
} from "./services/voucherService";
export { reportService } from "./services/reportService";
export { godownService, serialService } from "./services/godownService";
export {
  manufacturingService,
  jobWorkService,
} from "./services/manufacturingService";
export { accountService } from "./services/accountService";
export { gstService } from "./services/gstService";
export {
  settingsService,
  type Branding,
  type InvoiceSettingsView,
  type TeamPresence,
} from "./services/settingsService";
export { documentService, type DocumentRow } from "./services/documentService";
export { unitService, type UnitRow } from "./services/unitService";
export {
  customFieldService,
  type CustomFieldInput,
} from "./services/customFieldService";
export * from "./print/voucherHtml";
export * from "./print/messages";
export * from "./print/mail";
export * from "./print/upi";
export * from "./print/cheque";
export * from "./print/statementHtml";
export { printService, type PrintableVoucher } from "./services/printService";
export { type FirmRow } from "./services/firmService";
export {
  searchService,
  type SearchHit,
  type SearchResults,
} from "./services/searchService";
export {
  notificationService,
  reminderService,
  type NoticeRow,
  type NoticeList,
} from "./services/notificationService";
export { bankService, type ReconciliationView } from "./services/bankService";
export {
  backupService,
  readBackup,
  type BackupStatus,
  type BackupSummary,
} from "./services/backupService";
export { auditService } from "./services/auditService";
export {
  catalogService,
  type SalespersonList,
} from "./services/catalogService";
export * from "./text";

// For the API: the demo books, used to fill a local database (db/seed.ts)
export { buildSeed, secondDemoFirm, blankBooks } from "./mock/seed";
export type { Db as MockDb } from "./mock/db";
export { cleanItem, cleanParty } from "./mock/db";
// The write rules (numbering, GST, settling bills), run by the API on a snapshot of the firm's books
export {
  cancelBlocker,
  cancelVoucher,
  restoreBlocker,
  restoreVoucher,
  createContra,
  createExpense,
  createJournal,
  createInventoryJournal,
  createStockTransfer,
  createProduction,
  createJobWork,
  allocatePartyPayments,
  createNote,
  createOrder,
  createPayment,
  createPurchase,
  createReceipt,
  createSale,
  createSales,
  createRetailSale,
  walkInParty,
  draftSaleMargin,
  type SaleMarginInput,
  editBlocker,
  setCleared,
  updateInvoice,
  updateInvoiceSettings,
} from "./mock/db";
export {
  ALL_YEARS,
  DEFAULT_NUMBERING,
  counterYear,
  formatVoucherNumber,
  nextSequence,
  numberingRule,
  seriesPrefix,
  DEFAULT_RETAIL_PREFIX,
  retailPrefixOf,
  parseCounterKey,
  counterKeyOf,
} from "./books/base";
export { WALK_IN_PARTY_NAME, retailDetails } from "./books/invoices";
export * from "./precision";
export * from "./accounting/voucherSnapshot";
export { checkInvoiceNumbers } from "./accounting/invoiceValidation";
export * from "./dashboardLayout";
export * from "./features";
export * from "./portal";
export * from "./print/portalHtml";
export * from "./dsc";
export * from "./accounting/godowns";
export * from "./accounting/serials";
export * from "./accounting/payroll";
export * from "./print/payslip";
export { payrollService } from "./services/payrollService";
export * from "./accounting/manufacturing";
export * from "./accounting/jobWork";
export * from "./print/barcode";
export * from "./billScan";
