import {
  ageing,
  openBills,
  overdueSummary,
  vouchersByParty,
  partyBills,
  partyBalance,
  newestFirst,
  stockQty,
  inventoryValue,
  scopeBooks,
  type TaxScope,
  isLowStock,
  isOverStock,
  itemStockMovements,
  itemProfit,
  ledgerStatement,
  today,
  collectionBills,
  unallocatedMoney,
  unappliedNoteCredit,
  refundableByBook,
  type Role,
} from "@repo/core";
import type { Db } from "@repo/backend/db/client";
import {
  canReadBooks,
  canReadParty,
  canReadVoucher,
  forbiddenRead,
  onlyOwn,
  onlyOwnBills,
  ownVoucherIds,
} from "../../lib/read-permissions";
import {
  loadReportBooks,
  loadReportSnapshot,
} from "@repo/backend/modules/reports/books";
import { partiesRepo } from "./parties.repo";
import { itemsRepo } from "./items.repo";
import { toPartyRow } from "./parties.service";
import { toItemRow } from "./items.service";
import {
  notFound,
  pageOf,
  pageStart,
} from "@repo/backend/modules/masters/shared";
import type { PartyListParams } from "@repo/contracts";

export async function listParties(
  db: Db,
  firmId: string,
  query: PartyListParams,
  role: Role,
) {
  if (query.type && !canReadParty(role, query.type)) throw forbiddenRead();
  const start = pageStart(query.cursor);
  const rows = await partiesRepo.list(db, firmId, {
    ...query,
    type: canReadBooks(role) ? query.type : "customer",
    offset: start,
  });
  const { vouchers } = await loadReportBooks(db, firmId);
  const parties = rows.map(toPartyRow);
  const byParty = vouchersByParty(parties, vouchers);
  return pageOf(
    parties.map((party) => ({
      ...party,
      ...overdueSummary(
        collectionBills(party, byParty.get(party.id) ?? [], today()),
      ),
    })),
    start,
    query.limit,
  );
}

export async function readParty(
  db: Db,
  firmId: string,
  id: string,
  role: Role,
  userId: string,
) {
  const row = await partiesRepo.get(db, firmId, id);
  if (!row) throw notFound("party");
  if (!canReadParty(role, row.type)) throw forbiddenRead();
  const party = toPartyRow(row);
  const books = await loadReportBooks(db, firmId);
  const { vouchers } = books;
  // The party screen's open bills feed payment TDS, which needs their GST-free value.
  const bills = partyBills(party, vouchers, today(), { taxable: true });
  const balance = partyBalance(party, vouchers);
  // The totals are the customer's; the entries listed are only the caller's own.
  const own = await ownVoucherIds(db, firmId, role, userId);
  return {
    ...party,
    party,
    balance,
    ...overdueSummary(collectionBills(party, vouchers, today())),
    unallocated: unallocatedMoney(party, vouchers),
    unappliedCredit: unappliedNoteCredit(party, vouchers, today()),
    refundable: refundableByBook(party, books, today(), today()),
    bills: onlyOwnBills(bills, own),
    openBills: onlyOwnBills(openBills(bills), own),
    ageing: ageing(bills),
    overLimitBy:
      party.creditLimit > 0 ? Math.max(balance - party.creditLimit, 0) : 0,
    transactions: newestFirst(
      onlyOwn(vouchers, own).filter(
        (v) =>
          v.status !== "draft" &&
          canReadVoucher(role, v.type) &&
          (v.partyId === id ||
            v.journalLines?.some((l) => l.account === `party:${id}`)),
      ),
      // The latest few, without print copies; the tab pages through /vouchers/page.
    )
      .slice(0, PARTY_RECENT_ENTRIES)
      .map(({ snapshot: _print, ...voucher }) => voucher),
  };
}

const PARTY_RECENT_ENTRIES = 20;

export async function readItem(db: Db, firmId: string, id: string) {
  return db.transaction(
    async (db) => {
      const row = await itemsRepo.get(db, firmId, id);
      if (!row) throw notFound("item");
      const item = toItemRow(row);
      const { vouchers } = await loadReportBooks(db, firmId);
      const qty = stockQty(item, vouchers);
      return {
        ...item,
        item,
        qty,
        value: inventoryValue(item, vouchers),
        lowStock: isLowStock(item, qty),
        overStock: isOverStock(item, qty),
        // The latest few; the full list pages through /items/:id/movements.
        movements: itemStockMovements(item, vouchers).reverse().slice(0, 20),
        profit: itemProfit(item, vouchers),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/** Every stock movement of one item, newest first. */
export async function readItemMovements(db: Db, firmId: string, id: string) {
  const { items, vouchers } = await loadReportBooks(db, firmId);
  const item = items.find((i) => i.id === id);
  return item ? itemStockMovements(item, vouchers).reverse() : [];
}

export async function readLedgerStatement(
  db: Db,
  firmId: string,
  id: string,
  tax: TaxScope = "all",
) {
  const books = scopeBooks(await loadReportSnapshot(db, firmId), tax);
  const ledger = books.ledgers.find((row) => row.id === id);
  if (!ledger) throw notFound("account");
  return { ledger, ...ledgerStatement(ledger, books.vouchers, books.parties) };
}
