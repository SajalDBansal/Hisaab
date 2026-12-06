/**
 * Reports pack 2, stock side (doc 37, T50): inventory valuation, group-wise
 * stock, batch-wise stock, stock by party, highest selling, slow moving,
 * negative stock and the stock journal summary. Every figure replays the same
 * FIFO lots as the stock summary, so values agree with the balance sheet.
 * Costs (values) are shown only to roles that may see them (`books.costs`).
 */
import { isPosted } from "../accounting/bills";
import { calcLine } from "../accounting/invoice";
import { challanHoldsStock } from "../accounting/challans";
import {
  stockMovements,
  stockVouchersAsOf,
  tracksStock,
} from "../accounting/stock";
import { baseQty } from "../accounting/stockInputs";
import {
  purchaseLineCost,
  stockLots,
  vouchersByItem,
  type StockLot,
} from "../accounting/stockLots";
import { addDays, daysBetween, formatDate } from "../dates";
import type { Item, Voucher } from "../types";
import {
  appendTotals,
  moneyColumn,
  numberColumn,
  reportRow,
  textColumn,
  voucherParty,
} from "./helpers";
import type {
  ReportBooks,
  ReportColumn,
  ReportRequest,
  ReportRow,
  ReportSection,
} from "./types";

const qty3 = (n: number) => Math.round(n * 1000) / 1000;
const sumQty = (lots: StockLot[]) => qty3(lots.reduce((s, l) => s + l.qty, 0));
const sumValue = (lots: StockLot[]) => lots.reduce((s, l) => s + l.value, 0);
const groupName = (item: Item) => item.group || "Ungrouped";

/** Value columns and cells only for roles that may see costs. */
const costsShown = (books: ReportBooks) => books.costs !== false;
function costCells<T>(books: ReportBooks, cells: T[]): T[] {
  return costsShown(books) ? cells : [];
}

interface ItemFlow {
  item: Item;
  openingQty: number;
  openingValue: number;
  inQty: number;
  inValue: number;
  outQty: number;
  outValue: number;
  closingQty: number;
  closingValue: number;
}

/**
 * Opening, in, out and closing for each stocked item in the period. Inward value
 * is purchase cost, the cost a sales return puts back and any added value
 * (landed cost, count surplus); outward value is what balances to the closing
 * lots, i.e. the FIFO cost of sales, purchase returns and losses.
 */
export function stockFlows(
  books: ReportBooks,
  from: string,
  to: string,
): ItemFlow[] {
  const goods = books.items.filter(tracksStock);
  const before = addDays(from, -1);
  const atEnd = vouchersByItem(stockVouchersAsOf(books.vouchers, to));
  const atStart = vouchersByItem(stockVouchersAsOf(books.vouchers, before));
  return goods.map((item) => {
    const costs = new Map<string, number>();
    const own = atEnd.get(item.id) ?? [];
    const closing = stockLots(item, own, undefined, costs);
    const opening = stockLots(item, atStart.get(item.id) ?? []);
    let inQty = 0;
    let inValue = 0;
    for (const m of stockMovements(item.id, own))
      if (m.date >= from && m.qty > 0) inQty += m.qty;
    for (const v of own) {
      if (!isPosted(v) || v.date < from || v.date > to) continue;
      const adjustment = v.inventoryAdjustment;
      if (adjustment?.itemId === item.id) {
        if (adjustment.value > 0) inValue += adjustment.value;
        continue;
      }
      if (v.type !== "purchase" && v.type !== "credit-note") continue;
      (v.lines ?? []).forEach((line, index) => {
        if (line.itemId !== item.id) return;
        inValue +=
          v.type === "purchase"
            ? (line.stockCost ?? purchaseLineCost(line, v))
            : (costs.get(`${v.id}:${index}`) ?? 0);
      });
    }
    const openingQty = sumQty(opening);
    const openingValue = sumValue(opening);
    const closingQty = sumQty(closing);
    const closingValue = sumValue(closing);
    inQty = qty3(inQty);
    return {
      item,
      openingQty,
      openingValue,
      inQty,
      inValue,
      outQty: qty3(openingQty + inQty - closingQty),
      outValue: openingValue + inValue - closingValue,
      closingQty,
      closingValue,
    };
  });
}

const moved = (f: ItemFlow) =>
  f.openingQty || f.inQty || f.outQty || f.closingQty || f.closingValue;

/** Inventory valuation: each item's opening, in, out and closing with FIFO values. */
export function stockValuationSection(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection {
  const rows = stockFlows(books, request.from, request.to)
    .filter((f) => request.includeZeroBalances || moved(f))
    .sort(
      (a, b) =>
        groupName(a.item).localeCompare(groupName(b.item)) ||
        a.item.name.localeCompare(b.item.name),
    );
  return appendTotals({
    title: "Inventory valuation (FIFO cost)",
    columns: [
      textColumn("Group"),
      textColumn("Item"),
      textColumn("Unit"),
      numberColumn("Opening qty"),
      moneyColumn("Opening value"),
      numberColumn("In qty"),
      moneyColumn("In value"),
      numberColumn("Out qty"),
      moneyColumn("Out value"),
      numberColumn("Closing qty"),
      moneyColumn("Closing value"),
    ],
    rows: rows.map((f) =>
      reportRow(
        groupName(f.item),
        f.item.name,
        f.item.unit,
        f.openingQty,
        f.openingValue,
        f.inQty,
        f.inValue,
        f.outQty,
        f.outValue,
        f.closingQty,
        f.closingValue,
      ),
    ),
  });
}

/** Group / category-wise stock with the period's in and out values per group. */
export function groupStockSection(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection {
  const groups = new Map<
    string,
    {
      items: number;
      inStock: number;
      opening: number;
      inValue: number;
      outValue: number;
      closing: number;
    }
  >();
  for (const f of stockFlows(books, request.from, request.to)) {
    if (!request.includeZeroBalances && !moved(f)) continue;
    const key = groupName(f.item);
    const g = groups.get(key) ?? {
      items: 0,
      inStock: 0,
      opening: 0,
      inValue: 0,
      outValue: 0,
      closing: 0,
    };
    g.items += 1;
    if (f.closingQty > 0) g.inStock += 1;
    g.opening += f.openingValue;
    g.inValue += f.inValue;
    g.outValue += f.outValue;
    g.closing += f.closingValue;
    groups.set(key, g);
  }
  return appendTotals({
    title: "Stock by group",
    columns: [
      textColumn("Group"),
      numberColumn("Items"),
      numberColumn("Items in stock"),
      moneyColumn("Opening value"),
      moneyColumn("In value"),
      moneyColumn("Out value"),
      moneyColumn("Closing value"),
    ],
    rows: [...groups]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, g]) =>
        reportRow(
          name,
          g.items,
          g.inStock,
          g.opening,
          g.inValue,
          g.outValue,
          g.closing,
        ),
      ),
  });
}

/** Lots in hand on the report date, with their batch and expiry. */
export function batchStockSection(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection {
  const byItem = vouchersByItem(stockVouchersAsOf(books.vouchers, request.to));
  const rows: ReportRow[] = [];
  for (const item of books.items
    .filter(tracksStock)
    .sort((a, b) => a.name.localeCompare(b.name)))
    for (const lot of stockLots(item, byItem.get(item.id) ?? [])
      .filter((l) => l.qty !== 0)
      .sort(
        (a, b) =>
          (a.expiryDate ?? "9999").localeCompare(b.expiryDate ?? "9999") ||
          a.date.localeCompare(b.date),
      ))
      rows.push(
        reportRow(
          item.name,
          lot.batchNumber ?? "",
          lot.expiryDate ? formatDate(lot.expiryDate) : "",
          lot.number,
          lot.date === "0001-01-01" ? "" : formatDate(lot.date),
          lot.qty,
          item.unit,
          ...costCells(books, [lot.value]),
        ),
      );
  const section = {
    title: "Stock in hand by batch",
    columns: [
      textColumn("Item"),
      textColumn("Batch"),
      textColumn("Expiry"),
      textColumn("Bill"),
      textColumn("Bought on"),
      numberColumn("Quantity"),
      textColumn("Unit"),
      ...costCells<ReportColumn>(books, [moneyColumn("Value")]),
    ],
    rows,
  };
  return costsShown(books) ? appendTotals(section) : section;
}

const PARTY_STOCK_TYPES = new Set([
  "sale",
  "purchase",
  "credit-note",
  "debit-note",
]);

/** Contact-wise stock: what each customer and supplier took or gave, by item. */
export function partyStockSection(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection {
  const rows = new Map<
    string,
    {
      party: string;
      kind: string;
      item: string;
      unit: string;
      inQty: number;
      outQty: number;
      value: number;
    }
  >();
  for (const v of books.vouchers) {
    const challan = v.type === "delivery-note" && challanHoldsStock(v);
    if (
      !isPosted(v) ||
      (!PARTY_STOCK_TYPES.has(v.type) && !challan) ||
      v.date < request.from ||
      v.date > request.to ||
      (request.partyId && v.partyId !== request.partyId)
    )
      continue;
    const party = voucherParty(books, v);
    const inward = v.type === "purchase" || v.type === "credit-note";
    const sign = v.type === "credit-note" || v.type === "debit-note" ? -1 : 1;
    (v.lines ?? []).forEach((line) => {
      if (v.type === "sale" && line.stockFulfilledById) return;
      const item = books.items.find((i) => i.id === line.itemId);
      if (!tracksStock(item)) return;
      const key = `${v.partyId}:${line.itemId}`;
      const row = rows.get(key) ?? {
        party: party?.name ?? "",
        kind: party?.type === "supplier" ? "Supplier" : "Customer",
        item: item?.name ?? "",
        unit: item?.unit ?? "",
        inQty: 0,
        outQty: 0,
        value: 0,
      };
      const q = baseQty(line);
      if (inward) row.inQty = qty3(row.inQty + q);
      else row.outQty = qty3(row.outQty + q);
      if (!challan) row.value += sign * calcLine(line, !!v.interState).taxable;
      rows.set(key, row);
    });
  }
  // Supplier bill values are purchase costs: only for roles that see costs.
  const showValue = costsShown(books);
  const section = {
    title: "Stock by party",
    columns: [
      textColumn("Party"),
      textColumn("Type"),
      textColumn("Item"),
      textColumn("Unit"),
      numberColumn("Stock in"),
      numberColumn("Stock out"),
      numberColumn("Net"),
      ...(showValue ? [moneyColumn("Bill value (net of returns)")] : []),
    ],
    rows: [...rows.values()]
      .sort(
        (a, b) =>
          a.party.localeCompare(b.party) || a.item.localeCompare(b.item),
      )
      .map((r) =>
        reportRow(
          r.party,
          r.kind,
          r.item,
          r.unit,
          r.inQty,
          r.outQty,
          qty3(r.inQty - r.outQty),
          ...(showValue ? [r.value] : []),
        ),
      ),
  };
  return showValue ? appendTotals(section) : section;
}

/** Net sales per item in the period (returns taken off), with FIFO cost. */
function itemSales(books: ReportBooks, from: string, to: string) {
  const byItem = vouchersByItem(books.vouchers);
  const result = new Map<
    string,
    { qty: number; value: number; cost: number; lastSale?: string }
  >();
  for (const item of books.items.filter(tracksStock)) {
    const own = byItem.get(item.id) ?? [];
    const costs = new Map<string, number>();
    stockLots(item, own, undefined, costs);
    const row = {
      qty: 0,
      value: 0,
      cost: 0,
      lastSale: undefined as string | undefined,
    };
    for (const v of own) {
      const sign = v.type === "sale" ? 1 : v.type === "credit-note" ? -1 : 0;
      if (!isPosted(v) || !sign || v.date > to) continue;
      (v.lines ?? []).forEach((line, index) => {
        if (line.itemId !== item.id) return;
        if (sign > 0 && (!row.lastSale || v.date > row.lastSale))
          row.lastSale = v.date;
        if (v.date < from) return;
        row.qty = qty3(row.qty + sign * baseQty(line));
        row.value += sign * calcLine(line, !!v.interState).taxable;
        row.cost += sign * (costs.get(`${v.id}:${index}`) ?? 0);
      });
    }
    result.set(item.id, row);
  }
  return result;
}

const percent = (part: number, whole: number) =>
  whole ? Math.round((part / whole) * 1000) / 10 : 0;

/** Highest selling items: ranked by net sales value, with share and gross margin. */
export function topSellingSection(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection {
  const sales = itemSales(books, request.from, request.to);
  const ranked = books.items
    .filter((i) => (sales.get(i.id)?.qty ?? 0) > 0)
    .map((item) => ({ item, ...sales.get(item.id)! }))
    .sort((a, b) => b.value - a.value || b.qty - a.qty);
  const totalValue = ranked.reduce((s, r) => s + r.value, 0);
  const showCost = costsShown(books);
  return appendTotals(
    {
      title: "Highest selling items",
      columns: [
        numberColumn("Rank"),
        textColumn("Item"),
        textColumn("Group"),
        numberColumn("Quantity sold"),
        textColumn("Unit"),
        moneyColumn("Net sales"),
        numberColumn("Share %"),
        ...(showCost
          ? [
              moneyColumn("Cost of sales"),
              moneyColumn("Gross profit"),
              numberColumn("Margin %"),
            ]
          : []),
      ],
      rows: ranked.map((r, index) =>
        reportRow(
          index + 1,
          r.item.name,
          groupName(r.item),
          r.qty,
          r.item.unit,
          r.value,
          percent(r.value, totalValue),
          ...(showCost
            ? [r.cost, r.value - r.cost, percent(r.value - r.cost, r.value)]
            : []),
        ),
      ),
    },
    "Total",
  );
}

/**
 * Slow-moving items: stock in hand on the report date that the period's sales
 * would not clear, longest unsold first. With zero balances on, every item in
 * stock is listed.
 */
export function slowMovingSection(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection {
  const sales = itemSales(books, request.from, request.to);
  const byItem = vouchersByItem(stockVouchersAsOf(books.vouchers, request.to));
  const rows = books.items
    .filter(tracksStock)
    .map((item) => {
      const lots = stockLots(item, byItem.get(item.id) ?? []).filter(
        (l) => l.qty > 0,
      );
      const sold = sales.get(item.id);
      const oldest = lots
        .map((l) => l.date)
        .filter((d) => d !== "0001-01-01")
        .sort()[0];
      return {
        item,
        qty: sumQty(lots),
        value: sumValue(lots),
        soldQty: sold?.qty ?? 0,
        lastSale: sold?.lastSale,
        oldest,
      };
    })
    .filter(
      (r) => r.qty > 0 && (request.includeZeroBalances || r.soldQty < r.qty),
    )
    .map((r) => ({
      ...r,
      idle: daysBetween(
        r.lastSale ?? r.oldest ?? books.firm.fyStart,
        request.to,
      ),
    }))
    .sort((a, b) => b.idle - a.idle || a.item.name.localeCompare(b.item.name));
  const showCost = costsShown(books);
  const section = {
    title: "Slow-moving items",
    columns: [
      textColumn("Item"),
      textColumn("Group"),
      numberColumn("In stock"),
      textColumn("Unit"),
      numberColumn("Sold in period"),
      textColumn("Last sale"),
      numberColumn("Days without a sale"),
      ...(showCost ? [moneyColumn("Stock value")] : []),
    ],
    rows: rows.map((r) =>
      reportRow(
        r.item.name,
        groupName(r.item),
        r.qty,
        r.item.unit,
        r.soldQty,
        r.lastSale ? formatDate(r.lastSale) : "Never",
        r.idle,
        ...(showCost ? [r.value] : []),
      ),
    ),
  };
  return showCost ? appendTotals(section) : section;
}

/** Items below zero on the report date, or that went below zero in the period. */
export function negativeStockSection(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection {
  const byItem = vouchersByItem(stockVouchersAsOf(books.vouchers, request.to));
  const rows: ReportRow[] = [];
  for (const item of books.items.filter(tracksStock)) {
    let balance = item.openingStock;
    let lowest = Infinity;
    let lowestOn = "";
    let firstOn = "";
    for (const m of stockMovements(item.id, byItem.get(item.id) ?? [])) {
      balance = qty3(balance + m.qty);
      if (m.date < request.from) continue;
      if (balance < 0 && !firstOn) firstOn = m.date;
      if (balance < lowest) {
        lowest = balance;
        lowestOn = m.date;
      }
    }
    if (balance >= 0 && !(lowest < 0)) continue;
    rows.push(
      reportRow(
        item.name,
        groupName(item),
        item.unit,
        balance,
        lowest < 0 ? lowest : balance,
        lowest < 0 ? formatDate(lowestOn) : "",
        firstOn ? formatDate(firstOn) : "Before the period",
      ),
    );
  }
  return {
    title: "Negative stock",
    columns: [
      textColumn("Item"),
      textColumn("Group"),
      textColumn("Unit"),
      numberColumn("Stock on the report date"),
      numberColumn("Lowest in the period"),
      textColumn("Lowest on"),
      textColumn("First below zero"),
    ],
    rows,
  };
}

const ADJUSTMENT_LABELS = {
  count: "Stock count",
  damage: "Damage / loss",
  "landed-cost": "Landed cost",
  reversal: "Reversal",
} as const;

/** Stock journal summary: every stock count, damage, landed cost and reversal. */
export function stockJournalSection(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection {
  const entries = books.vouchers
    .filter(
      (
        v,
      ): v is Voucher & {
        inventoryAdjustment: NonNullable<Voucher["inventoryAdjustment"]>;
      } =>
        isPosted(v) &&
        !!v.inventoryAdjustment &&
        v.date >= request.from &&
        v.date <= request.to,
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.number.localeCompare(b.number),
    );
  const showCost = costsShown(books);
  const section = {
    title: "Stock journal summary",
    columns: [
      textColumn("Date"),
      textColumn("Entry"),
      textColumn("Kind"),
      textColumn("Item"),
      numberColumn("Quantity change"),
      textColumn("Unit"),
      ...(showCost ? [moneyColumn("Value change")] : []),
      textColumn("Reason"),
    ],
    rows: entries.map((v) => {
      const a = v.inventoryAdjustment;
      const item = books.items.find((i) => i.id === a.itemId);
      return reportRow(
        formatDate(v.date),
        v.number,
        ADJUSTMENT_LABELS[a.kind],
        item?.name ?? "",
        a.quantity,
        item?.unit ?? "",
        ...(showCost ? [a.value] : []),
        a.reason,
      );
    }),
  };
  return showCost ? appendTotals(section) : section;
}
