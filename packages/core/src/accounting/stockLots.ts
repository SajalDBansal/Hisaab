import type { BookScope, InvoiceLine, Item, TaxScope, Voucher } from "../types";
import { challanHoldsStock } from "./challans";
import { mulDivRound, thousandths } from "../money";
import { calcLine } from "./invoice";
import { baseQty, stockVouchersAsOf, tracksStock } from "./stockInputs";
import { bookScopeOf } from "./bookScope";

export interface StockLot {
  id: string;
  itemId: string;
  number: string;
  date: string;
  bookScope: BookScope;
  qty: number;
  value: number;
  unitCost: number;
  minimumQty: number;
  /** Batch and expiry from the purchase line (or the item's opening batch), doc 37 T38. */
  batchNumber?: string;
  expiryDate?: string;
  /**
   * Quantity in each godown by godown key (doc 37, T32), once some of the lot
   * is outside the main godown. Missing = the whole lot is in the main godown.
   */
  godowns?: Record<string, number>;
  /** Serial numbers in stock (doc 37, T33): serial -> godown key, oldest first. */
  serials?: Record<string, string>;
}

/** One movement of a serial number (doc 37, T33), for the serial report. */
export interface SerialEvent {
  itemId: string;
  serial: string;
  voucherId: string;
  number: string;
  date: string;
  type: string;
  direction: "in" | "out" | "move";
  /** Godown key after the movement (in, move) or before it (out). */
  godownId: string;
  lotId: string;
}

/** A serial number an entry can't move (doc 37, T33). */
export interface SerialIssue {
  voucherId: string;
  serial: string;
  message: string;
}

/** Collects serial movements and problems while lots are replayed. */
export interface SerialWatch {
  issues: SerialIssue[];
  trail: SerialEvent[];
}

const quantity = (n: number) => Math.round(n * 1000) / 1000;

/** The built-in godown every lot is in unless it was bought into or moved to another (doc 37, T32). */
export const MAIN_GODOWN = "main";
export const MAIN_GODOWN_NAME = "Main godown";
/** A line's or lot's godown: a missing id means the main godown. */
export const godownKey = (id?: string | null) => id || MAIN_GODOWN;
/** Stock sent to a job worker (doc 37, T41) stays yours, kept under this key. */
export const jobWorkerKey = (partyId: string) => `jw:${partyId}`;
export const isJobWorkerKey = (key: string) => key.startsWith("jw:");
/** The lot a production entry makes (doc 37, T40). */
export const productionLotId = (v: Pick<Voucher, "id">) => `production:${v.id}`;

/** Items whose stock a voucher moves by its transfer, production or count. */
export function stockJournalItems(v: Voucher): string[] {
  return [
    ...(v.inventoryAdjustment ? [v.inventoryAdjustment.itemId] : []),
    ...(v.stockTransfer?.lines ?? []).map((l) => l.itemId),
    ...(v.production
      ? [v.production.itemId, ...v.production.components.map((c) => c.itemId)]
      : []),
  ];
}

/** Lots a voucher's transfer or production takes stock from. */
export function stockJournalLots(v: Voucher): string[] {
  return [
    ...(v.stockTransfer?.lines ?? []).map((l) => l.lotId),
    ...(v.production?.components ?? []).map((c) => c.lotId),
  ];
}

/** How much of a lot is in one godown. */
export function lotQtyIn(lot: Pick<StockLot, "qty" | "godowns">, key: string) {
  if (lot.godowns) return lot.godowns[key] ?? 0;
  return key === MAIN_GODOWN ? lot.qty : 0;
}

/** Change a lot's stock in one godown; a deficit in any godown is remembered like a lot deficit. */
function adjustLot(lot: StockLot, key: string, qty: number, value: number) {
  if (lot.godowns || key !== MAIN_GODOWN) {
    const godowns = lot.godowns ?? { [MAIN_GODOWN]: lot.qty };
    godowns[key] = quantity((godowns[key] ?? 0) + qty);
    lot.minimumQty = Math.min(lot.minimumQty, godowns[key]);
    lot.godowns = godowns;
  }
  lot.qty = quantity(lot.qty + qty);
  lot.value += value;
  lot.minimumQty = Math.min(lot.minimumQty, lot.qty);
}

/** Move part of a lot from one godown to another; the lot's quantity and value stay the same. */
function moveLot(lot: StockLot, from: string, to: string, qty: number) {
  if (from === to) return;
  const godowns = lot.godowns ?? { [MAIN_GODOWN]: lot.qty };
  godowns[from] = quantity((godowns[from] ?? 0) - qty);
  godowns[to] = quantity((godowns[to] ?? 0) + qty);
  lot.minimumQty = Math.min(lot.minimumQty, godowns[from]);
  lot.godowns = godowns;
}
export const purchaseLotId = (v: Voucher, index: number) =>
  v.lines?.[index]?.stockLotId ?? `purchase:${v.id}:${index}`;

/** Recover the saved acquisition cost; older purchases use their own invoice amounts. */
export function purchaseLineCost(
  line: InvoiceLine,
  v: Pick<Voucher, "taxMode" | "interState">,
) {
  const total = calcLine(line, !!v.interState);
  return total.taxable + (v.taxMode && v.taxMode !== "regular" ? total.tax : 0);
}

interface StockAllocation {
  lot: StockLot;
  qty: number;
  cost: number;
}

/** Remove selected stock, preserving a visible deficit for legacy entries with missing purchases. */
function consumeStock(
  lots: StockLot[],
  line: InvoiceLine,
  scope: BookScope,
  lotId?: string,
  purchaseReturn = false,
) {
  let left = baseQty(line);
  const used: StockAllocation[] = [];
  const key = godownKey(line.godownId);
  const candidates = lotId
    ? lots.filter((lot) => lot.id === lotId)
    : lots.filter((lot) => lot.bookScope === scope && lotQtyIn(lot, key) > 0);
  const take = (lot: StockLot, qty: number, cost: number) => {
    adjustLot(lot, key, -qty, -cost);
    used.push({ lot, qty, cost });
    left = quantity(left - qty);
  };
  for (const lot of candidates) {
    const qty = lotId ? left : Math.min(left, lotQtyIn(lot, key));
    // Depleting returns release all carrying cost; issued sale and partial-return costs stay frozen.
    const cost =
      purchaseReturn && qty === lot.qty
        ? lot.value
        : line.stockCost !== undefined && lotId
          ? line.stockCost
          : qty === lot.qty
            ? lot.value
            : Math.round(qty * lot.unitCost);
    take(lot, qty, cost);
    if (left <= 0) break;
  }
  if (left > 0) take(lots[0], left, Math.round(left * lots[0].unitCost));
  return used;
}

/** Reverse original allocations; cumulative rounding makes several partial returns equal one full return. */
function restoreStock(
  lots: StockLot[],
  line: InvoiceLine,
  allocations: StockAllocation[],
  sourceQty: number,
  previouslyReturned: number,
) {
  const qty = baseQty(line);
  const namedLot = lots.find((lot) => lot.id === line.stockLotId);
  const proportional = (amount: number, round: (n: number) => number) =>
    round((amount * (previouslyReturned + qty)) / sourceQty) -
    round((amount * previouslyReturned) / sourceQty);
  const restored = namedLot
    ? [
        {
          lot: namedLot,
          qty,
          cost: line.stockCost ?? Math.round(qty * namedLot.unitCost),
        },
      ]
    : allocations.map((a) => ({
        lot: a.lot,
        qty: proportional(a.qty, quantity),
        cost: proportional(a.cost, Math.round),
      }));
  const key = godownKey(line.godownId);
  for (const allocation of restored) {
    adjustLot(allocation.lot, key, allocation.qty, allocation.cost);
    if (allocation.lot.qty > 0)
      allocation.lot.unitCost = allocation.lot.value / allocation.lot.qty;
  }
  return restored.reduce((sum, allocation) => sum + allocation.cost, 0);
}

/**
 * Serial bookkeeping of one replay (doc 37, T33). Each lot keeps the serials in
 * stock with their godown; units moved without serials take the oldest ones,
 * so the serials always match the stock.
 */
function serialBook(item: Item, watch?: SerialWatch) {
  const known = new Set<string>();
  const event = (
    v: Voucher,
    serial: string,
    direction: SerialEvent["direction"],
    godownId: string,
    lotId: string,
  ) =>
    watch?.trail.push({
      itemId: item.id,
      serial,
      voucherId: v.id,
      number: v.number,
      date: v.date,
      type: v.stockTransfer
        ? "transfer"
        : v.inventoryAdjustment
          ? "adjustment"
          : v.type,
      direction,
      godownId,
      lotId,
    });
  const issue = (v: Voucher, serial: string, message: string) =>
    watch?.issues.push({ voucherId: v.id, serial, message });
  const oldest = (lot: StockLot, key: string, count: number) =>
    Object.entries(lot.serials ?? {})
      .filter(([, at]) => at === key)
      .slice(0, Math.max(0, Math.round(count)))
      .map(([serial]) => serial);
  return {
    /** New units: each serial must be new to this item. */
    add(
      v: Voucher,
      lot: StockLot,
      key: string,
      serials?: string[],
      fresh = true,
    ) {
      for (const serial of serials ?? []) {
        if (fresh && known.has(serial))
          issue(
            v,
            serial,
            `Serial ${serial} of ${item.name} is already in your books.`,
          );
        else if (lot.serials?.[serial] !== undefined)
          issue(
            v,
            serial,
            `Serial ${serial} of ${item.name} is already in stock.`,
          );
        known.add(serial);
        lot.serials = { ...lot.serials, [serial]: key };
        event(v, serial, "in", key, lot.id);
      }
    },
    /** Units leaving: the serials named, or the oldest ones in that godown. */
    remove(
      v: Voucher,
      lots: { lot: StockLot; qty: number }[],
      key: string,
      serials?: string[],
    ) {
      if (!serials?.length) {
        for (const { lot, qty } of lots)
          for (const serial of oldest(lot, key, qty)) {
            delete lot.serials![serial];
            event(v, serial, "out", key, lot.id);
          }
        return;
      }
      for (const serial of serials) {
        const found = lots.find(({ lot }) => lot.serials?.[serial] === key);
        if (!found) {
          issue(
            v,
            serial,
            `Serial ${serial} of ${item.name} is not in stock${key === MAIN_GODOWN ? "" : " in this godown"}.`,
          );
          continue;
        }
        delete found.lot.serials![serial];
        event(v, serial, "out", key, found.lot.id);
      }
    },
    move(
      v: Voucher,
      lot: StockLot,
      from: string,
      to: string,
      qty: number,
      serials?: string[],
    ) {
      for (const serial of serials?.length ? serials : oldest(lot, from, qty)) {
        if (lot.serials?.[serial] !== from) {
          issue(
            v,
            serial,
            `Serial ${serial} of ${item.name} is not in that godown.`,
          );
          continue;
        }
        lot.serials[serial] = to;
        event(v, serial, "move", to, lot.id);
      }
    },
  };
}

/** Replay stock by lot; legacy sales consume FIFO without rewriting their issued invoices. */
export function stockLots(
  item: Item,
  vouchers: Voucher[],
  asOf?: string,
  costs?: Map<string, number>,
  watch?: SerialWatch,
): StockLot[] {
  if (!tracksStock(item)) return [];
  const serials = serialBook(item, watch);
  const openingBatch = item.batch
    ? {
        ...(item.batch.number ? { batchNumber: item.batch.number } : {}),
        ...(item.batch.expiry ? { expiryDate: item.batch.expiry } : {}),
      }
    : {};
  const openingScope =
    item.openingBookScope ?? (item.taxType === "nongst" ? "nongst" : "gst");
  const openingCost = item.openingCost ?? item.purchasePrice;
  const lots: StockLot[] = item.openingLots?.length
    ? item.openingLots.map((lot) => ({
        ...lot,
        itemId: item.id,
        number: "Opening stock",
        date: "0001-01-01",
        value: Math.round(lot.qty * lot.unitCost),
        minimumQty: lot.qty,
        ...openingBatch,
      }))
    : [
        {
          id: `opening:${item.id}`,
          itemId: item.id,
          number: "Opening stock",
          date: "0001-01-01",
          bookScope: openingScope,
          qty: item.openingStock,
          value: Math.round(item.openingStock * openingCost),
          unitCost: openingCost,
          minimumQty: item.openingStock,
          ...openingBatch,
        },
      ];
  const rows = (asOf ? stockVouchersAsOf(vouchers, asOf) : vouchers)
    .filter((v) => v.status === "posted")
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt),
    );
  const consumed = new Map<string, StockAllocation[]>();
  const returned = new Map<string, number>();
  const byId = new Map(vouchers.map((v) => [v.id, v]));
  for (const v of rows) {
    const transfer = v.stockTransfer;
    if (transfer) {
      const from = transfer.fromJobWorkerId
        ? jobWorkerKey(transfer.fromJobWorkerId)
        : godownKey(transfer.fromGodownId);
      const to = transfer.toJobWorkerId
        ? jobWorkerKey(transfer.toJobWorkerId)
        : godownKey(transfer.toGodownId);
      for (const row of transfer.lines) {
        if (row.itemId !== item.id) continue;
        const lot = lots.find((l) => l.id === row.lotId);
        if (!lot) continue;
        moveLot(lot, from, to, row.qty);
        serials.move(v, lot, from, to, row.qty, row.serials);
      }
      // A job work receipt can also make goods from what stays with the job worker.
      if (!v.production) continue;
    }
    const production = v.production;
    if (production) {
      // Components leave oldest first at their frozen cost; the goods arrive as a new lot (doc 37, T40).
      const from = production.jobWorkerId
        ? jobWorkerKey(production.jobWorkerId)
        : godownKey(production.godownId);
      for (const part of production.components) {
        if (part.itemId !== item.id) continue;
        const lot = lots.find((l) => l.id === part.lotId);
        if (!lot) continue;
        adjustLot(lot, from, -part.qty, -part.stockCost);
        serials.remove(v, [{ lot, qty: part.qty }], from);
      }
      if (production.itemId === item.id) {
        const key = godownKey(production.godownId);
        lots.push({
          id: productionLotId(v),
          itemId: item.id,
          number: v.number,
          date: v.date,
          bookScope: production.bookScope,
          qty: production.qty,
          value: production.stockCost,
          unitCost: production.qty ? production.stockCost / production.qty : 0,
          minimumQty: production.qty,
          ...(key !== MAIN_GODOWN
            ? { godowns: { [key]: production.qty } }
            : {}),
        });
      }
      continue;
    }
    const adjustment = v.inventoryAdjustment;
    if (adjustment?.itemId === item.id) {
      const lot = lots.find((row) => row.id === adjustment.lotId);
      if (lot) {
        const key = godownKey(adjustment.godownId);
        adjustLot(lot, key, adjustment.quantity, adjustment.value);
        if (lot.qty) lot.unitCost = lot.value / lot.qty;
        if (adjustment.quantity > 0)
          serials.add(v, lot, key, adjustment.serials);
        else if (adjustment.quantity < 0)
          serials.remove(
            v,
            [{ lot, qty: -adjustment.quantity }],
            key,
            adjustment.serials,
          );
      }
      continue;
    }
    const inward = v.type === "purchase";
    const outward =
      v.type === "sale" || v.type === "debit-note" || challanHoldsStock(v);
    if (!inward && !outward && v.type !== "credit-note") continue;
    for (const [index, line] of (v.lines ?? []).entries()) {
      if (line.itemId !== item.id) continue;
      const qty = baseQty(line);
      const scope = line.bookScope ?? bookScopeOf(v);
      if (v.type === "sale" && line.stockFulfilledById) {
        const lot = lots.find((row) => row.id === line.stockLotId);
        const cost = line.stockCost ?? 0;
        if (lot) consumed.set(`${v.id}:${index}`, [{ lot, qty, cost }]);
        costs?.set(`${v.id}:${index}`, cost);
        continue;
      }
      if (inward) {
        const cost = line.stockCost ?? purchaseLineCost(line, v);
        lots.push({
          id: purchaseLotId(v, index),
          itemId: item.id,
          number: v.number,
          date: v.date,
          bookScope: scope,
          qty,
          value: cost,
          unitCost: qty ? cost / qty : 0,
          minimumQty: qty,
          ...(line.batchNumber ? { batchNumber: line.batchNumber } : {}),
          ...(line.expiryDate ? { expiryDate: line.expiryDate } : {}),
          ...(godownKey(line.godownId) !== MAIN_GODOWN
            ? { godowns: { [godownKey(line.godownId)]: qty } }
            : {}),
        });
        serials.add(
          v,
          lots[lots.length - 1],
          godownKey(line.godownId),
          line.serials,
        );
        continue;
      }
      const source = v.againstId ? byId.get(v.againstId) : undefined;
      const sourceIndex = line.sourceLine ?? index;
      const lotId =
        line.stockLotId ??
        (v.type === "debit-note" && source
          ? purchaseLotId(source, sourceIndex)
          : undefined);
      if (v.type === "credit-note") {
        const sourceKey = `${v.againstId}:${sourceIndex}`;
        const allocations = consumed.get(sourceKey) ?? [];
        const sourceQty = source?.lines?.[sourceIndex]
          ? baseQty(source.lines[sourceIndex])
          : qty;
        const prior = returned.get(sourceKey) ?? 0;
        const cost = restoreStock(lots, line, allocations, sourceQty, prior);
        const back =
          lots.find((l) => l.id === line.stockLotId) ?? allocations[0]?.lot;
        if (back && line.serials?.length) {
          const sold = new Set(source?.lines?.[sourceIndex]?.serials ?? []);
          const wrong = line.serials.find((s) => !sold.has(s));
          if (wrong)
            watch?.issues.push({
              voucherId: v.id,
              serial: wrong,
              message: `Serial ${wrong} wasn't sold on this bill.`,
            });
          serials.add(v, back, godownKey(line.godownId), line.serials, false);
        }
        returned.set(sourceKey, quantity(prior + qty));
        costs?.set(`${v.id}:${index}`, cost);
        continue;
      }
      const used = consumeStock(
        lots,
        line,
        scope,
        lotId,
        v.type === "debit-note",
      );
      serials.remove(v, used, godownKey(line.godownId), line.serials);
      consumed.set(`${v.id}:${index}`, used);
      costs?.set(
        `${v.id}:${index}`,
        used.reduce((sum, a) => sum + a.cost, 0),
      );
    }
  }
  return lots;
}

/**
 * Each item's own vouchers, in book order. A return's source bill holds the same
 * item, so replaying an item over its own vouchers gives the same lots as
 * replaying it over the whole book, without rescanning the book per item.
 */
export function vouchersByItem(vouchers: Voucher[]): Map<string, Voucher[]> {
  const byItem = new Map<string, Voucher[]>();
  const add = (itemId: string, v: Voucher) => {
    const list = byItem.get(itemId);
    if (!list) byItem.set(itemId, [v]);
    else if (list[list.length - 1] !== v) list.push(v);
  };
  for (const v of vouchers) {
    for (const id of stockJournalItems(v)) add(id, v);
    for (const line of v.lines ?? []) add(line.itemId, v);
  }
  return byItem;
}

/** Lots of many items, in `items` order: stockLots for each, in one pass over the book. */
export function stockLotsFor(
  items: Item[],
  vouchers: Voucher[],
  asOf?: string,
  costs?: Map<string, number>,
  watch?: SerialWatch,
): StockLot[][] {
  const byItem = vouchersByItem(
    asOf ? stockVouchersAsOf(vouchers, asOf) : vouchers,
  );
  return items.map((item) =>
    stockLots(item, byItem.get(item.id) ?? [], undefined, costs, watch),
  );
}

export function inventoryValue(
  item: Item,
  vouchers: Voucher[],
  scope: TaxScope = "all",
) {
  return stockLots(item, vouchers)
    .filter((l) => scope === "all" || l.bookScope === scope)
    .reduce((sum, l) => sum + l.value, 0);
}

/** Shown when an item has stock in both books and the sale didn't say which to use. */
export const STOCK_BOOK_CHOICE_MESSAGE =
  "This item has stock in both the GST and non-GST books. Choose which stock to sell from.";

/**
 * Give each sale line its stock. A chosen lot is used as is; otherwise stock comes
 * oldest first (FIFO) from the line's book, or the only book holding the item.
 * A line needing several lots becomes one line per lot, so returns, cancellations
 * and costs keep working lot by lot; prints merge them back into one row.
 * `available` is copied, so callers can pass cached lots.
 * Lines of the `services` items (id -> default book) take no stock (doc 37, T39).
 */
export function allocateStock(
  available: StockLot[],
  lines: InvoiceLine[],
  services: ReadonlyMap<string, BookScope> = new Map(),
): InvoiceLine[] {
  const pool = available.map((lot) => ({
    ...lot,
    ...(lot.godowns ? { godowns: { ...lot.godowns } } : {}),
    ...(lot.serials ? { serials: { ...lot.serials } } : {}),
  }));
  const take = (lot: StockLot, line: InvoiceLine, qty: number) => {
    const stockCost =
      qty === lot.qty ? lot.value : Math.round(qty * lot.unitCost);
    adjustLot(lot, godownKey(line.godownId), -qty, -stockCost);
    for (const serial of line.serials ?? []) delete lot.serials?.[serial];
    return { ...line, stockLotId: lot.id, stockCost, bookScope: lot.bookScope };
  };
  return lines.flatMap((line) => {
    const serviceScope = services.get(line.itemId);
    if (serviceScope) {
      const {
        stockLotId: _lot,
        stockCost: _cost,
        batchNumber: _batch,
        expiryDate: _expiry,
        serials: _serials,
        ...rest
      } = line;
      void [_lot, _cost, _batch, _expiry, _serials];
      return [{ ...rest, bookScope: line.bookScope ?? serviceScope }];
    }
    const key = godownKey(line.godownId);
    const inGodown = key === MAIN_GODOWN ? "" : " in this godown";
    const choices = pool.filter(
      (l) => l.itemId === line.itemId && lotQtyIn(l, key) > 0,
    );
    const qty = baseQty(line);
    let parts: { lot: StockLot; qty: number; serials?: string[] }[] = [];
    if (line.serials?.length) {
      // Serial numbers picked (doc 37, T33): each unit comes from its own lot.
      for (const serial of line.serials) {
        const lot = choices.find(
          (l) =>
            l.serials?.[serial] === key &&
            (!line.stockLotId || l.id === line.stockLotId),
        );
        if (!lot)
          throw new Error(
            `Serial ${serial} is not in stock${inGodown} on this date.`,
          );
        const part = parts.find((p) => p.lot === lot);
        if (part) {
          part.qty = quantity(part.qty + 1);
          part.serials!.push(serial);
        } else parts.push({ lot, qty: 1, serials: [serial] });
      }
      if (quantity(parts.reduce((s, p) => s + p.qty, 0)) !== qty)
        throw new Error(`Pick ${qty} serial numbers for this line.`);
      if (
        line.bookScope &&
        parts.some((p) => p.lot.bookScope !== line.bookScope)
      )
        throw new Error(STOCK_BOOK_CHOICE_MESSAGE);
    } else if (line.stockLotId) {
      const lot = choices.find((l) => l.id === line.stockLotId);
      if (!lot)
        throw new Error(
          choices.length
            ? `The chosen stock batch has no stock left${inGodown} on this date. Choose another batch.`
            : `No stock available${inGodown} on this date. Record the purchase first.`,
        );
      if (qty > lotQtyIn(lot, key))
        throw new Error(
          `Only ${lotQtyIn(lot, key)} units remain in ${lot.number}${inGodown}.`,
        );
      return [take(lot, line, qty)];
    } else {
      if (!choices.length)
        throw new Error(
          `No stock available${inGodown} on this date. Record the purchase first.`,
        );
      const scopes = [...new Set(choices.map((l) => l.bookScope))];
      const scope =
        line.bookScope ?? (scopes.length === 1 ? scopes[0] : undefined);
      if (!scope) throw new Error(STOCK_BOOK_CHOICE_MESSAGE);
      const fifo = choices.filter((l) => l.bookScope === scope);
      const inStock = quantity(
        fifo.reduce((sum, l) => sum + lotQtyIn(l, key), 0),
      );
      if (qty > inStock)
        throw new Error(
          `Only ${inStock} units are in ${scope === "gst" ? "GST" : "non-GST"} stock${inGodown} on this date.`,
        );
      let left = qty;
      for (const lot of fifo) {
        if (left <= 0) break;
        const used = quantity(Math.min(left, lotQtyIn(lot, key)));
        parts.push({ lot, qty: used });
        left = quantity(left - used);
      }
    }
    parts = parts.filter((p) => p.qty > 0);
    if (parts.length === 1) return [take(parts[0].lot, line, qty)];
    // Split in the unit the line was entered in; the flat discount follows quantity.
    const factor = line.per?.factor ?? 1;
    let done = 0;
    let discountGiven = 0;
    return parts.map((part, index) => {
      const partQty = quantity(part.qty / factor);
      if (Math.abs(partQty * factor - part.qty) > 1e-9)
        throw new Error(
          `This quantity uses more than one stock batch and can't be split in ${line.per?.unit}. Enter it in the item's base unit or choose a batch.`,
        );
      done = quantity(done + part.qty);
      let discountAmount = line.discountAmount;
      if (line.discountAmount !== undefined) {
        const upTo =
          index === parts.length - 1
            ? line.discountAmount
            : mulDivRound(
                line.discountAmount,
                thousandths(done),
                thousandths(qty),
              );
        discountAmount = upTo - discountGiven;
        discountGiven = upTo;
      }
      return take(
        part.lot,
        {
          ...line,
          qty: partQty,
          discountAmount,
          ...(part.serials ? { serials: part.serials } : {}),
        },
        part.qty,
      );
    });
  });
}

/**
 * Service items and the book their lines go to when the sale doesn't say:
 * non-GST services, and every service of a firm without GST, to the non-GST book.
 */
export function serviceBooks(
  items: Item[],
  defaultScope: BookScope = "gst",
): Map<string, BookScope> {
  return new Map(
    items
      .filter((item) => !tracksStock(item))
      .map((item) => [
        item.id,
        item.taxType === "nongst" ? "nongst" : defaultScope,
      ]),
  );
}

/** Select stock for sale lines from the books as they stood on `date`. */
export function selectStockLines(
  items: Item[],
  vouchers: Voucher[],
  lines: InvoiceLine[],
  date: string,
  /** Book of service lines that don't name one ("nongst" for firms without GST). */
  serviceScope: BookScope = "gst",
): InvoiceLine[] {
  return allocateStock(
    stockLotsFor(items, vouchers, date).flat(),
    lines,
    serviceBooks(items, serviceScope),
  );
}

export interface ExpiringLot {
  itemId: string;
  itemName: string;
  unit: string;
  group: string;
  lotId: string;
  /** The purchase bill number, or "Opening stock". */
  source: string;
  batchNumber?: string;
  expiryDate: string;
  qty: number;
  value: number;
  /** Negative once expired. */
  daysLeft: number;
  status: "expired" | "expiring";
}

const dayNumber = (date: string) =>
  Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/**
 * Stock lots still in hand on `asOf` whose expiry date is on or before
 * `asOf` + `withinDays` (doc 37, T38), soonest first: expired lots, then those
 * expiring within the window. For the Expiring items report and a dashboard
 * expiry timeline. Values are at FIFO cost.
 */
export function expiringLots(
  items: Item[],
  vouchers: Voucher[],
  asOf: string,
  withinDays = 30,
  scope: TaxScope = "all",
): ExpiringLot[] {
  const lots = stockLotsFor(items, vouchers, asOf);
  const today = dayNumber(asOf);
  return items
    .flatMap((item, index) =>
      lots[index]
        .filter(
          (lot) =>
            lot.qty > 0 &&
            !!lot.expiryDate &&
            (scope === "all" || lot.bookScope === scope),
        )
        .map((lot): ExpiringLot => {
          const daysLeft = Math.round(dayNumber(lot.expiryDate!) - today);
          return {
            itemId: item.id,
            itemName: item.name,
            unit: item.unit,
            group: item.group,
            lotId: lot.id,
            source: lot.number,
            ...(lot.batchNumber ? { batchNumber: lot.batchNumber } : {}),
            expiryDate: lot.expiryDate!,
            qty: lot.qty,
            value: lot.value,
            daysLeft,
            status: daysLeft < 0 ? "expired" : "expiring",
          };
        }),
    )
    .filter((row) => row.daysLeft <= withinDays)
    .sort(
      (a, b) =>
        a.expiryDate.localeCompare(b.expiryDate) ||
        a.itemName.localeCompare(b.itemName) ||
        a.lotId.localeCompare(b.lotId),
    );
}

/** Backdated entries must also leave enough stock for already-issued later invoices. */
export function assertLotsAvailable(
  items: Item[],
  vouchers: Voucher[],
  ids: string[],
) {
  for (const lot of stockLotsFor(items, vouchers).flat()) {
    if (ids.includes(lot.id) && lot.minimumQty < 0)
      throw new Error(
        `Stock in ${lot.number} is already used by another entry. Review its sales and returns first.`,
      );
  }
}
