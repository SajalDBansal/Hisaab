import type {
  InventoryAdjustment,
  ISODate,
  Item,
  NewJournalInput,
  Voucher,
} from "../types";
import { challanMovesStock } from "./challans";
import type { Books } from "./generalLedger";
import { acc, describeAccount, groupInfo } from "./accounts";
import { assertSerials, cleanSerials, needsSerials } from "./serials";

/**
 * The serials a count or loss of a serial-tracked item moves (doc 37, T33):
 * one per unit removed or added, checked against the stock they leave or the
 * serials already in the books.
 */
function serialsMoved(
  books: Books,
  item: Item,
  input: StockAdjustmentInput,
  difference: number,
): { serials?: string[] } {
  const serials = cleanSerials(input.serials);
  if (!needsSerials(books, item) || input.kind === "landed-cost") {
    if (serials.length)
      throw new Error(`${item.name} doesn't track serial numbers.`);
    return {};
  }
  const units = Math.abs(difference);
  if (serials.length !== units)
    throw new Error(
      `List ${units} serial number${units === 1 ? "" : "s"} of ${item.name} ${difference < 0 ? "removed" : "added"} (${serials.length} given).`,
    );
  const trial: Voucher = {
    id: "adjustment-check",
    type: "journal",
    number: "",
    date: input.date,
    status: "posted",
    amount: 0,
    createdAt: new Date().toISOString(),
    inventoryAdjustment: {
      kind: input.kind,
      itemId: item.id,
      lotId: input.lotId,
      quantity: difference,
      value: 0,
      reason: input.reason,
      ...(input.godownId ? { godownId: input.godownId } : {}),
      serials,
    },
  };
  assertSerials(books.items, [...books.vouchers, trial], trial);
  return { serials };
}
import {
  godownKey,
  lotQtyIn,
  MAIN_GODOWN,
  stockJournalItems,
  stockJournalLots,
  stockLots,
} from "./stockLots";

export interface StockAdjustmentInput {
  kind: "count" | "damage" | "landed-cost";
  itemId: string;
  lotId: string;
  date: ISODate;
  expectedQty: number;
  expectedValue: number;
  quantity?: number;
  amount?: number;
  offsetAccount?: string;
  reason: string;
  /** The godown counted or damaged (doc 37, T32); missing = main. */
  godownId?: string;
  /** Serials removed (loss, count down) or added (count up), doc 37 T33. */
  serials?: string[];
}

const quantity = (value: number) => Math.round(value * 1000) / 1000;
const movesStock = (voucher: Voucher) =>
  !!voucher.inventoryAdjustment ||
  !!voucher.stockTransfer ||
  !!voucher.production ||
  ["sale", "purchase", "credit-note", "debit-note"].includes(voucher.type) ||
  challanMovesStock(voucher);

/** A later stock count/cost must not silently rewrite already frozen sale costs. */
function assertLatest(books: Books, item: Item, date: string) {
  if (
    books.vouchers.some(
      (v) =>
        v.status === "posted" &&
        movesStock(v) &&
        v.date > date &&
        (v.inventoryAdjustment?.itemId === item.id ||
          stockJournalItems(v).includes(item.id) ||
          v.lines?.some((line) => line.itemId === item.id)),
    )
  )
    throw new Error(
      "Use a date on or after the latest stock movement for this item.",
    );
}

function costSource(books: Books, key: string) {
  const info = describeAccount(key, books);
  const validLedger = books.ledgers.some(
    (ledger) => acc.ledger(ledger.id) === key,
  );
  const validExpense =
    key.startsWith("expense:") ||
    books.accounts?.some(
      (account) =>
        acc.account(account.id) === key &&
        groupInfo(account.group).nature === "expense",
    );
  if (!validLedger && !validExpense)
    throw new Error(
      "Choose cash, bank or an expense account for the landed cost.",
    );
  return info;
}

/** Periodic stock accounting reclassifies purchase cost; closing stock is valued separately. */
export function prepareStockAdjustment(
  books: Books,
  input: StockAdjustmentInput,
): {
  journal: NewJournalInput;
  movement: InventoryAdjustment;
} {
  const item = books.items.find((row) => row.id === input.itemId);
  if (!item) throw new Error("Item not found.");
  assertLatest(books, item, input.date);
  const lot = stockLots(item, books.vouchers, input.date).find(
    (row) => row.id === input.lotId,
  );
  if (!lot) throw new Error("Stock lot not found.");
  const key = godownKey(input.godownId);
  // A count or damage is of the stock in one godown; landed cost is of the whole lot.
  const inGodown = input.kind === "landed-cost" ? lot.qty : lotQtyIn(lot, key);
  if (
    quantity(input.expectedQty) !== inGodown ||
    input.expectedValue !== lot.value
  )
    throw new Error(
      "Stock changed. Refresh the lot before saving this adjustment.",
    );
  if (lot.qty < 0 || lot.value < 0)
    throw new Error("Resolve negative stock before adjusting this lot.");
  const difference =
    input.kind === "landed-cost"
      ? 0
      : input.kind === "count"
        ? quantity((input.quantity ?? 0) - inGodown)
        : -quantity(input.quantity ?? 0);
  if (inGodown + difference < 0)
    throw new Error("The adjustment exceeds the available stock.");
  if (input.kind === "landed-cost" && lot.qty <= 0)
    throw new Error("Only stock still on hand can receive landed cost.");
  const value =
    input.kind === "landed-cost"
      ? (input.amount ?? 0)
      : difference === -lot.qty
        ? -lot.value
        : Math.round(difference * lot.unitCost);
  if (!Number.isSafeInteger(value) || (!value && !difference))
    throw new Error("The adjustment must change the stock quantity or value.");
  if (!Number.isSafeInteger(lot.value + value) || lot.value + value < 0)
    throw new Error("The resulting stock value exceeds the supported amount.");
  const offset =
    input.kind === "landed-cost"
      ? costSource(books, input.offsetAccount ?? "")
      : {
          key:
            difference < 0
              ? acc.expense("Stock Loss")
              : acc.income("Stock Surplus"),
          name: difference < 0 ? "Stock Loss" : "Stock Surplus",
        };
  const movement: InventoryAdjustment = {
    kind: input.kind,
    itemId: item.id,
    lotId: lot.id,
    quantity: difference,
    value,
    reason: input.reason,
    ...(input.kind !== "landed-cost" && key !== MAIN_GODOWN
      ? { godownId: key }
      : {}),
    ...serialsMoved(books, item, input, difference),
  };
  return {
    movement,
    journal: {
      date: input.date,
      bookScope: lot.bookScope,
      narration: `${input.kind}: ${item.name}. ${input.reason}`,
      lines:
        value === 0
          ? []
          : [
              {
                account: acc.purchase,
                name: "Purchase cost adjustment",
                debit: Math.max(value, 0),
                credit: Math.max(-value, 0),
              },
              {
                account: offset.key,
                name: offset.name,
                debit: Math.max(-value, 0),
                credit: Math.max(value, 0),
              },
            ],
    },
  };
}

/** Reverse the original frozen value, rejecting consumed value or duplicate reversals. */
export function prepareStockReversal(
  books: Books,
  original: Voucher,
  date: ISODate,
  reason: string,
) {
  const movement = original.inventoryAdjustment;
  if (!movement || movement.kind === "reversal" || original.status !== "posted")
    throw new Error("Choose a posted inventory adjustment.");
  if (
    books.vouchers.some(
      (v) =>
        v.status === "posted" &&
        v.inventoryAdjustment?.reversesId === original.id,
    )
  )
    throw new Error("This adjustment is already reversed.");
  if (date < original.date)
    throw new Error("A reversal cannot precede its adjustment.");
  const item = books.items.find((row) => row.id === movement.itemId);
  if (!item) throw new Error("Item not found.");
  assertLatest(books, item, date);
  const originalIndex = books.vouchers.findIndex((v) => v.id === original.id);
  const later = books.vouchers.some(
    (v, index) =>
      v.status === "posted" &&
      movesStock(v) &&
      v.id !== original.id &&
      (v.date > original.date ||
        (v.date === original.date &&
          (v.createdAt > original.createdAt ||
            (v.createdAt === original.createdAt && index > originalIndex)))) &&
      (v.inventoryAdjustment?.lotId === movement.lotId ||
        stockJournalLots(v).includes(movement.lotId) ||
        v.lines?.some(
          (line) =>
            line.itemId === item.id &&
            (!line.stockLotId || line.stockLotId === movement.lotId),
        )),
  );
  if (later)
    throw new Error("Reverse later movements using this stock lot first.");
  return {
    movement: {
      ...movement,
      kind: "reversal" as const,
      quantity: -movement.quantity,
      value: -movement.value,
      reason,
      reversesId: original.id,
    },
    journal: {
      date,
      bookScope: original.bookScope,
      narration: `Reverse ${original.number}: ${reason}`,
      lines: (original.journalLines ?? []).map((line) => ({
        ...line,
        debit: line.credit,
        credit: line.debit,
      })),
    },
  };
}
