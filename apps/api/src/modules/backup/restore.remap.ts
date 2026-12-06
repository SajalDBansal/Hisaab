import { v7 as uuidv7 } from "uuid";
import { Id, type FirmExportData } from "@repo/contracts";
import { AppError } from "@repo/backend/lib/app-error";
import { remapExtendedBooks, remapIssuedSnapshot } from "./restore.extensions";

export function unsupported(message: string): never {
  throw new AppError("RESTORE_UNSUPPORTED", message, 422);
}

// Business IDs and historical actors have separate maps; actors never become login accounts.
export function restoreIds(data: FirmExportData) {
  const records = new Map<string, string>([[data.organization.id, uuidv7()]]);
  for (const value of Object.values(data)) {
    if (!Array.isArray(value)) continue;
    for (const row of value)
      if ("id" in row) {
        if (records.has(row.id))
          unsupported("Record IDs must be unique across the export.");
        records.set(row.id, uuidv7());
      }
  }
  const actors = new Map<string, string>();
  for (const value of [
    ...data.auditLog.map((r) => r.userId),
    ...data.bookControlEvents.map((r) => r.userId),
    ...data.loanEvents.map((r) => r.userId),
    ...data.masterImportBatches.map((r) => r.userId),
    ...data.settlementEntries.map((r) => r.userId),
    ...data.creditApprovals.map((r) => r.userId),
    ...data.creditApprovalUses.map((r) => r.userId),
    ...data.orderFulfillments.map((r) => r.userId),
    ...data.associateEvents.map((r) => r.userId),
    ...data.vouchers.map((r) => r.createdBy),
    ...(data.recurringSchedules ?? []).map((r) => r.createdBy),
    ...(data.pendingEntries ?? []).flatMap((r) => [
      r.createdBy,
      r.submittedBy,
      r.reviewedBy,
    ]),
  ])
    if (value && !actors.has(value)) actors.set(value, uuidv7());
  const id = (value: string) =>
    records.get(value) ??
    unsupported("A referenced record is missing from the export.");
  const optional = (value: string | null) => (value ? id(value) : null);
  function actor(value: string): string;
  function actor(value: string | null): string | null;
  function actor(value: string | null) {
    return value
      ? (actors.get(value) ?? unsupported("A historical actor is missing."))
      : null;
  }
  const account = (key: string) => {
    const [kind, ...rest] = key.split(":");
    if (["party", "ledger", "account"].includes(kind))
      return `${kind}:${id(rest.join(":"))}`;
    return key;
  };
  const lots = new Map<string, string>();
  const lotItems = new Map<string, string>();
  for (const item of data.items)
    for (const lot of item.openingLots ?? []) {
      if (lots.has(lot.id) || records.has(lot.id))
        unsupported("Opening stock lot IDs must be unique.");
      lots.set(lot.id, uuidv7());
      lotItems.set(lot.id, item.id);
    }
  const purchases = new Set(
    data.vouchers.filter((r) => r.type === "purchase").map((r) => r.id),
  );
  for (const line of data.voucherLines)
    if (purchases.has(line.voucherId)) {
      const old =
        line.stockLotId ?? `purchase:${line.voucherId}:${line.position}`;
      if (lots.has(old)) unsupported("Purchase stock lot IDs are duplicated.");
      if (
        line.stockLotId &&
        !Id.safeParse(old).success &&
        old !== `purchase:${line.voucherId}:${line.position}`
      )
        unsupported(
          "This legacy stock-lot format is not supported for restore.",
        );
      lots.set(
        old,
        line.stockLotId
          ? uuidv7()
          : `purchase:${id(line.voucherId)}:${line.position}`,
      );
      lotItems.set(old, line.itemId);
    }
  // Production lots (doc 37, T40) are named after their voucher.
  for (const voucher of data.vouchers)
    if (voucher.production) {
      const old = `production:${voucher.id}`;
      lots.set(old, `production:${id(voucher.id)}`);
      lotItems.set(old, voucher.production.itemId);
    }
  function lot(value: string, itemId: string): string;
  function lot(value: string | null, itemId: string): string | null;
  function lot(value: string | null, itemId: string) {
    if (!value) return null;
    if (value === `opening:${itemId}`) return `opening:${id(itemId)}`;
    if (lotItems.get(value) !== itemId)
      unsupported("A stock lot belongs to a different item.");
    return (
      lots.get(value) ??
      unsupported("A stock lot is not defined by this export's purchases.")
    );
  }
  return { id, optional, actor, account, lot, records, actors, lots };
}

/**
 * Recurring templates and pending entries keep a voucher's input as JSON:
 * every id in it (party, items, ledgers, "party:<id>" accounts) moves to the
 * new firm's records. Schedules come back paused, like reminders.
 */
function remapPendingBooks(
  data: FirmExportData,
  ids: ReturnType<typeof restoreIds>,
) {
  const deep = (value: unknown): unknown => {
    if (typeof value === "string") {
      const direct = ids.records.get(value);
      if (direct) return direct;
      const match = /^(party|ledger|account):(.+)$/.exec(value);
      const mapped = match?.[2] ? ids.records.get(match[2]) : undefined;
      return mapped && match ? `${match[1]}:${mapped}` : value;
    }
    if (Array.isArray(value)) return value.map(deep);
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([key, inner]) => [key, deep(inner)]),
      );
    return value;
  };
  const soft = (value: string | null) =>
    value ? (ids.records.get(value) ?? null) : null;
  for (const row of data.recurringSchedules ?? []) {
    row.template = deep(row.template) as Record<string, unknown>;
    row.sourceVoucherId = soft(row.sourceVoucherId);
    row.createdBy = ids.actor(row.createdBy);
    row.active = false;
  }
  for (const row of data.pendingEntries ?? []) {
    row.input = deep(row.input) as Record<string, unknown>;
    row.scheduleId = soft(row.scheduleId);
    row.partyId = soft(row.partyId);
    row.voucherId = soft(row.voucherId);
    row.createdBy = ids.actor(row.createdBy);
    row.submittedBy = ids.actor(row.submittedBy);
    row.reviewedBy = ids.actor(row.reviewedBy);
  }
}

export function remapBooks(source: FirmExportData, name: string) {
  const ids = restoreIds(source);
  const data = structuredClone(source);
  const firmId = ids.id(source.organization.id);
  data.organization = { ...data.organization, id: firmId, name };
  for (const [key, value] of Object.entries(data)) {
    if (key === "organization" || value === null) continue;
    for (const row of Array.isArray(value) ? value : [value]) {
      if ("firmId" in row) row.firmId = firmId;
      if ("id" in row) row.id = ids.id(row.id);
    }
  }
  data.invoiceSettings.bankLedgerId = ids.optional(
    data.invoiceSettings.bankLedgerId,
  );
  data.reminderSettings.enabled = false;
  for (const row of data.loans) row.accountId = ids.id(row.accountId);
  for (const row of data.loanRepaymentReferences) {
    row.loanId = ids.id(row.loanId);
    row.voucherId = ids.id(row.voucherId);
  }
  for (const row of data.loanEvents) row.loanId = ids.id(row.loanId);
  for (const row of data.masterImportBatches) {
    row.userId =
      ids.actor(row.userId) ?? unsupported("An import actor is missing.");
    row.result.batchId = ids.id(row.result.batchId);
    row.result.createdIds = row.result.createdIds.map((id) =>
      row.kind === "opening-stock"
        ? (ids.lots.get(id) ?? unsupported("An imported stock lot is missing."))
        : ids.id(id),
    );
    for (const lot of row.result.stockLots ?? []) {
      lot.id = ids.lot(lot.id, lot.itemId);
      lot.itemId = ids.id(lot.itemId);
    }
    for (const party of row.result.reconciliation?.parties ?? [])
      party.partyId = ids.id(party.partyId);
  }
  for (const row of data.openingAccounts)
    row.account = ids.account(row.account);
  // A restored firm has no members yet: salespersons lose their login link.
  for (const row of data.salespersons ?? []) row.userId = null;
  // Price lists (doc 37, T36): item rates and the parties' lists.
  for (const row of data.priceLists ?? [])
    for (const rate of row.rates) rate.itemId = ids.id(rate.itemId);
  // Bills of materials (doc 37, T40).
  for (const row of data.boms ?? []) {
    row.itemId = ids.id(row.itemId);
    for (const part of row.components) part.itemId = ids.id(part.itemId);
  }
  for (const row of data.parties)
    if (row.priceListId) row.priceListId = ids.id(row.priceListId);
  // Payroll (doc 37, T48): employees, journals, cash/bank and deduction accounts.
  const payrollAccount = (d: { account?: string }) => {
    if (d.account) d.account = ids.account(d.account);
  };
  for (const row of data.employees ?? [])
    row.deductions.forEach(payrollAccount);
  for (const row of data.payrollRuns ?? []) {
    row.journalId = ids.optional(row.journalId);
    for (const line of row.lines) {
      line.employeeId = ids.id(line.employeeId);
      line.deductions.forEach(payrollAccount);
    }
    for (const payment of row.payments) {
      payment.id = uuidv7();
      payment.journalId = ids.id(payment.journalId);
      payment.ledgerId = ids.id(payment.ledgerId);
      for (const l of payment.lines) l.employeeId = ids.id(l.employeeId);
    }
  }
  // Variants (doc 37, T35): parents are inserted before their variants.
  for (const row of data.items)
    if (row.parentId) row.parentId = ids.id(row.parentId);
  data.items.sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId));
  for (const row of data.vouchers) {
    if (row.salespersonId) row.salespersonId = ids.id(row.salespersonId);
    for (const key of [
      "partyId",
      "ledgerId",
      "toLedgerId",
      "againstId",
      "sourceId",
      "convertedToId",
    ] as const)
      row[key] = ids.optional(row[key]);
    row.createdBy = ids.actor(row.createdBy);
    if (row.bankClearings)
      row.bankClearings = Object.fromEntries(
        Object.entries(row.bankClearings).map(([id, date]) => [
          ids.id(id),
          date,
        ]),
      );
    if (row.snapshot) remapIssuedSnapshot(row.snapshot, ids);
  }
  for (const rows of [
    data.voucherLines,
    data.voucherCharges,
    data.journalLines,
    data.allocations,
    data.postings,
    data.stockMovements,
    data.auditLog,
  ])
    for (const row of rows) row.voucherId = ids.id(row.voucherId);
  for (const row of data.voucherLines) {
    row.stockLotId = ids.lot(row.stockLotId, row.itemId);
    row.itemId = ids.id(row.itemId);
    if (row.godownId) row.godownId = ids.id(row.godownId);
  }
  // Per-godown minimums (doc 37, T32) are keyed by godown id ("main" stays).
  for (const row of data.items)
    if (row.godownLevels)
      row.godownLevels = Object.fromEntries(
        Object.entries(row.godownLevels).map(([key, qty]) => [
          key === "main" ? key : ids.id(key),
          qty,
        ]),
      );
  for (const row of data.stockMovements) row.itemId = ids.id(row.itemId);
  for (const row of [...data.journalLines, ...data.postings])
    row.account = ids.account(row.account);
  for (const row of data.allocations) {
    row.billId = ids.optional(row.billId);
    row.openingPartyId = ids.optional(row.openingPartyId);
    row.openingBillId = ids.optional(row.openingBillId);
  }
  for (const row of data.remindersSent) row.partyId = ids.id(row.partyId);
  for (const row of data.documents) {
    row.partyId = ids.optional(row.partyId);
    row.voucherId = ids.optional(row.voucherId);
    if (row.accountKey) row.accountKey = ids.account(row.accountKey);
    row.s3Key = null;
    row.thumbnailKey = null;
    row.readyAt = null;
  }
  for (const row of [
    ...data.auditLog,
    ...data.bookControlEvents,
    ...data.loanEvents,
  ]) {
    row.userId =
      ids.actor(row.userId) ?? unsupported("Missing historical actor.");
    if (!row.userName.startsWith("[Imported] "))
      row.userName = `[Imported] ${row.userName}`;
  }
  remapExtendedBooks(data, source, ids);
  remapPendingBooks(data, ids);
  return { data, ids, firmId };
}
