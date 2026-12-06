/** Receipts, payments, expenses, journals and contra entries. */
import { claimsInputTax, gstModeOf } from "../accounting/gstMode";
import { calcInvoice } from "../accounting/invoice";
import { checkInvoiceNumbers } from "../accounting/invoiceValidation";
import { allocateAvailablePayments } from "../accounting/paymentAllocation";
import { checkRefund, refundType } from "../accounting/refunds";
import { today } from "../dates";
import { UNREGISTERED_SUPPLIER_GST_MESSAGE } from "../accounting/taxType";
import { captureVoucherSnapshot } from "../accounting/voucherSnapshot";
import {
  prepareStockTransfer,
  type StockTransferInput,
} from "../accounting/godowns";
import { assertLotsAvailable, stockJournalLots } from "../accounting/stockLots";
import {
  prepareJobWorkMove,
  prepareJobWorkOrder,
  type JobWorkMoveInput,
  type JobWorkOrderInput,
} from "../accounting/jobWork";
import {
  prepareProduction,
  type ProductionInput,
} from "../accounting/manufacturing";
import { assertSerials } from "../accounting/serials";
import type {
  InventoryAdjustment,
  ISODate,
  NewContraInput,
  NewExpenseInput,
  NewJournalInput,
  NewMoneyInput,
  Voucher,
} from "../types";
import { checkContra } from "../validation";
import type { CreateOptions, Db } from "./base";
import { findParty, logAudit, newId, takeNumber } from "./base";
// ---------------------------------------------------------------------------
// Receipts (money in) and payments (money out)
// ---------------------------------------------------------------------------

export function createReceipt(
  db: Db,
  input: NewMoneyInput,
  options: CreateOptions = {},
): Voucher {
  // TDS the customer deducted is kept (doc 37, T28): TDS receivable.
  return createMoneyVoucher(db, "receipt", input, options);
}

export function createPayment(
  db: Db,
  input: NewMoneyInput,
  options: CreateOptions = {},
): Voucher {
  return createMoneyVoucher(db, "payment", input, options);
}

function createMoneyVoucher(
  db: Db,
  type: "receipt" | "payment",
  input: NewMoneyInput,
  options: CreateOptions,
): Voucher {
  const party = findParty(db, input.partyId);
  const bookScope =
    input.bookScope ?? (gstModeOf(db.firm) === "off" ? "nongst" : "gst");
  // A payment to a customer or a receipt from a supplier is a refund (doc 37, T05).
  if (type === refundType(party))
    checkRefund(db, party, { ...input, bookScope }, today());
  const settles = input.amount + (input.tds?.amount ?? 0);
  const allocated = input.allocations.reduce((s, a) => s + a.amount, 0);
  if (allocated > settles)
    throw new Error("Bills settled are more than the amount");
  const voucher: Voucher = {
    id: newId("v"),
    type,
    number: takeNumber(db, type, input.date),
    bookScope,
    date: input.date,
    status: options.status ?? "posted",
    partyId: input.partyId,
    snapshot: captureVoucherSnapshot(db, input.partyId),
    mode: input.mode,
    ledgerId: input.ledgerId,
    reference: input.reference,
    allocations: input.allocations.filter((a) => a.amount > 0),
    tds: input.tds && input.tds.amount > 0 ? input.tds : undefined,
    amount: input.amount,
    narration: input.narration,
    pendingSync: options.pendingSync,
    createdAt: new Date().toISOString(),
  };
  db.vouchers.push(voucher);
  logAudit(db, "created", voucher);
  return voucher;
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

export function createExpense(
  db: Db,
  input: NewExpenseInput,
  options: CreateOptions = {},
): Voucher {
  const mode = gstModeOf(db.firm);
  // GST on an expense is a taxed charge, so GST reports and postings treat it like a purchase charge.
  const gst = input.gst?.rate ? input.gst : undefined;
  let taxed: Pick<Voucher, "partyId" | "charges" | "interState" | "taxMode"> =
    {};
  let amount = input.amount;
  if (gst) {
    if (!claimsInputTax(mode))
      throw new Error("Only a regular GST firm can claim GST on expenses.");
    const party = findParty(db, gst.partyId);
    if (party.type !== "supplier") throw new Error("Pick a supplier.");
    if (!party.gstin?.trim())
      throw new Error(UNREGISTERED_SUPPLIER_GST_MESSAGE);
    const interState = party.stateCode !== db.firm.stateCode;
    const charges = [
      { name: input.expenseHead, amount: gst.taxable, gstRate: gst.rate },
    ];
    checkInvoiceNumbers([], charges);
    amount = calcInvoice({ lines: [], charges, interState }).totalBeforeRound;
    taxed = { partyId: party.id, charges, interState, taxMode: mode };
  }
  const voucher: Voucher = {
    id: newId("v"),
    type: "expense",
    bookScope: gst
      ? "gst"
      : (input.bookScope ?? (mode === "off" ? "nongst" : "gst")),
    number: takeNumber(db, "expense", input.date),
    date: input.date,
    status: options.status ?? "posted",
    expenseHead: input.expenseHead,
    snapshot: captureVoucherSnapshot(db, taxed.partyId),
    ledgerId: input.ledgerId,
    mode: input.mode,
    ...taxed,
    amount,
    narration: input.narration,
    pendingSync: options.pendingSync,
    createdAt: new Date().toISOString(),
  };
  db.vouchers.push(voucher);
  logAudit(db, "created", voucher);
  return voucher;
}

// ---------------------------------------------------------------------------
// Journals
// ---------------------------------------------------------------------------

export function createJournal(
  db: Db,
  input: NewJournalInput,
  options: CreateOptions = {},
): Voucher {
  const lines = input.lines.filter((l) => l.debit > 0 || l.credit > 0);
  const debit = lines.reduce((s, l) => s + l.debit, 0);
  const credit = lines.reduce((s, l) => s + l.credit, 0);
  if (lines.length < 2 || debit !== credit)
    throw new Error("Debits must equal credits");
  return recordJournal(db, { ...input, lines }, debit, options);
}

/** Quantity-only stock corrections carry an audit voucher but no financial postings. */
export function createInventoryJournal(
  db: Db,
  input: NewJournalInput,
  movement: InventoryAdjustment,
): Voucher {
  const quantityOnly = movement.value === 0 && movement.quantity !== 0;
  if (quantityOnly && input.lines.length !== 0)
    throw new Error(
      "A quantity-only correction cannot contain financial lines.",
    );
  const voucher = quantityOnly
    ? recordJournal(db, input, 0, {})
    : createJournal(db, input);
  voucher.inventoryAdjustment = movement;
  return voucher;
}

/**
 * A stock transfer between godowns (doc 37, T32): a journal entry with no
 * postings that moves lots at cost. Later entries must still find their stock.
 */
export function createStockTransfer(
  db: Db,
  input: StockTransferInput,
  options: CreateOptions = {},
): Voucher {
  const transfer = prepareStockTransfer(db, input);
  const trial: Voucher = {
    id: "transfer-check",
    type: "journal",
    number: "",
    date: input.date,
    status: "posted",
    amount: 0,
    stockTransfer: transfer,
    createdAt: new Date().toISOString(),
  };
  assertLotsAvailable(
    db.items,
    [...db.vouchers, trial],
    transfer.lines.map((l) => l.lotId),
  );
  assertSerials(db.items, [...db.vouchers, trial], trial);
  const voucher = recordJournal(
    db,
    {
      date: input.date,
      narration: transfer.reason ?? "Stock transfer",
      lines: [],
    },
    0,
    options,
  );
  voucher.stockTransfer = transfer;
  return voucher;
}

/**
 * A production entry (doc 37, T40): a journal with no postings that consumes
 * components oldest first and makes a finished lot at their cost. A job
 * worker's id (doc 37, T41) takes the components from the stock with them.
 */
export function createProduction(
  db: Db,
  input: ProductionInput,
  options: CreateOptions & { jobWorkerId?: string; narration?: string } = {},
): Voucher {
  const production = prepareProduction(db, input, options.jobWorkerId);
  const trial: Voucher = {
    id: "production-check",
    type: "journal",
    number: "",
    date: input.date,
    status: "posted",
    amount: 0,
    production,
    createdAt: new Date().toISOString(),
  };
  // A backdated production must leave later entries their stock.
  assertLotsAvailable(
    db.items,
    [...db.vouchers, trial],
    production.components.map((c) => c.lotId),
  );
  const item = db.items.find((i) => i.id === production.itemId);
  const voucher = recordJournal(
    db,
    {
      date: input.date,
      narration:
        options.narration ??
        production.note ??
        `Production of ${production.qty} ${item?.unit ?? ""} ${item?.name ?? ""}`
          .replace(/s+/g, " ")
          .trim(),
      lines: [],
      bookScope: production.bookScope,
    },
    0,
    options,
  );
  voucher.production = production;
  return voucher;
}

/**
 * A job work order or material entry (doc 37, T41): a journal with no
 * postings carrying the job work and, on the out side, the stock it moves.
 */
export function createJobWork(
  db: Db,
  input: ({ kind: "order" } & JobWorkOrderInput) | JobWorkMoveInput,
  options: CreateOptions = {},
): Voucher {
  const prepared =
    input.kind === "order"
      ? prepareJobWorkOrder(db, input)
      : prepareJobWorkMove(db, input);
  const trial: Voucher = {
    id: "job-work-check",
    type: "journal",
    number: "",
    date: input.date,
    status: "posted",
    amount: 0,
    ...(prepared.stockTransfer
      ? { stockTransfer: prepared.stockTransfer }
      : {}),
    ...(prepared.production ? { production: prepared.production } : {}),
    createdAt: new Date().toISOString(),
  };
  // Backdated material entries must leave later entries their stock.
  assertLotsAvailable(
    db.items,
    [...db.vouchers, trial],
    stockJournalLots(trial),
  );
  if (prepared.stockTransfer)
    assertSerials(db.items, [...db.vouchers, trial], trial);
  const voucher = recordJournal(
    db,
    {
      date: input.date,
      narration: prepared.narration,
      lines: [],
      ...(prepared.production
        ? { bookScope: prepared.production.bookScope }
        : {}),
    },
    0,
    options,
  );
  voucher.jobWork = prepared.jobWork;
  if (prepared.stockTransfer) voucher.stockTransfer = prepared.stockTransfer;
  if (prepared.production) voucher.production = prepared.production;
  return voucher;
}

function recordJournal(
  db: Db,
  input: NewJournalInput,
  amount: number,
  options: CreateOptions,
): Voucher {
  const voucher: Voucher = {
    id: newId("v"),
    type: "journal",
    bookScope:
      input.bookScope ?? (gstModeOf(db.firm) === "off" ? "nongst" : "gst"),
    number: takeNumber(db, "journal", input.date),
    date: input.date,
    status: options.status ?? "posted",
    journalLines: input.lines,
    snapshot: captureVoucherSnapshot(db, undefined),
    amount,
    narration: input.narration,
    pendingSync: options.pendingSync,
    createdAt: new Date().toISOString(),
  };
  db.vouchers.push(voucher);
  logAudit(db, "created", voucher);
  return voucher;
}

/** Assign unused receipts/payments oldest first, preserving amounts and existing allocations. */
export function allocatePartyPayments(db: Db, partyId: string, asOf: ISODate) {
  const party = findParty(db, partyId);
  const { allocated, changes } = allocateAvailablePayments(db, party, asOf);
  for (const { voucher, before, allocated: added } of changes) {
    voucher.editedAt = new Date().toISOString();
    logAudit(
      db,
      "edited",
      voucher,
      [
        {
          field: "Bill allocation",
          before: String(before),
          after: String(before + added),
        },
      ],
      "Allocated on-account payment to oldest open bills",
    );
  }
  return { allocated };
}

// ---------------------------------------------------------------------------
// Contra: money between cash and bank
// ---------------------------------------------------------------------------

export function createContra(
  db: Db,
  input: NewContraInput,
  options: CreateOptions = {},
): Voucher {
  const problem = checkContra(input);
  if (problem) throw new Error(problem);
  const from = db.ledgers.find((l) => l.id === input.fromLedgerId);
  const to = db.ledgers.find((l) => l.id === input.toLedgerId);
  if (!from || !to) throw new Error("Account not found");
  const voucher: Voucher = {
    id: newId("v"),
    type: "contra",
    bookScope:
      input.bookScope ?? (gstModeOf(db.firm) === "off" ? "nongst" : "gst"),
    number: takeNumber(db, "contra", input.date),
    date: input.date,
    status: options.status ?? "posted",
    ledgerId: from.id,
    toLedgerId: to.id,
    reference: input.reference,
    amount: input.amount,
    // Shown in the cash book / bank book as the "particulars"
    narration:
      input.narration ||
      (from.kind === "cash"
        ? `Cash deposited in ${to.name}`
        : to.kind === "cash"
          ? `Cash withdrawn from ${from.name}`
          : `${from.name} → ${to.name}`),
    pendingSync: options.pendingSync,
    createdAt: new Date().toISOString(),
  };
  db.vouchers.push(voucher);
  logAudit(db, "created", voucher);
  return voucher;
}
