/**
 * Godowns (doc 37, T32): places stock is kept, transfers between them at cost,
 * and stock per godown. Every lot starts in the built-in main godown unless it
 * was bought into another, so a firm with the module off sees one stock.
 */
import { FeatureOffError, featureOn } from "../features";
import { isStoredQuantity } from "../precision";
import type {
  Godown,
  ID,
  ISODate,
  InvoiceLine,
  Item,
  StockTransfer,
  StockTransferLine,
  Voucher,
} from "../types";
import {
  MAIN_GODOWN,
  MAIN_GODOWN_NAME,
  godownKey,
  isJobWorkerKey,
  lotQtyIn,
  stockLotsFor,
} from "./stockLots";
import { tracksStock } from "./stockInputs";
import { cleanSerials, needsSerials, serialSwitchOffBlocker } from "./serials";

/** What the godown form sends. */
export interface GodownInput {
  name: string;
  address?: string;
  active: boolean;
}

/** The books a godown rule needs. */
export interface GodownBooks {
  items: Item[];
  vouchers: Voucher[];
  godowns?: Godown[];
  firmFeatures?: { features: Partial<Record<string, boolean>> };
}

const quantity = (n: number) => Math.round(n * 1000) / 1000;

export const godownsOn = (db: Pick<GodownBooks, "firmFeatures">) =>
  featureOn(db.firmFeatures?.features, "godowns");

/** A godown as saved: trimmed name (unique, not "Main godown") and address. */
export function cleanGodown(
  input: GodownInput,
  existing: Godown[],
  id?: ID,
): GodownInput {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name) throw new Error("Name the godown.");
  if (name.length > 60) throw new Error("Use at most 60 letters for the name.");
  const taken = (n: string) => n.trim().toLowerCase() === name.toLowerCase();
  if (
    taken(MAIN_GODOWN_NAME) ||
    existing.some((g) => g.id !== id && taken(g.name))
  )
    throw new Error("Another godown has this name.");
  const address = input.address?.trim().slice(0, 300);
  return { name, ...(address ? { address } : {}), active: input.active };
}

/** The godown's name; the main godown is built in. */
export function godownName(godowns: Godown[] | undefined, id?: string | null) {
  const key = godownKey(id);
  if (key === MAIN_GODOWN) return MAIN_GODOWN_NAME;
  return godowns?.find((g) => g.id === key)?.name ?? "Removed godown";
}

/** Godowns to pick from: the main godown first, then active ones by name. */
export function godownChoices(godowns: Godown[] | undefined, keep?: string) {
  return [
    { id: MAIN_GODOWN, name: MAIN_GODOWN_NAME },
    ...(godowns ?? [])
      .filter((g) => g.active || g.id === keep)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((g) => ({ id: g.id, name: g.name })),
  ];
}

/**
 * Lines of a bill naming godowns: the module must be on and each godown must
 * exist; goods may only come into an active godown. A godown already on the
 * saved bill (`previous`) stays allowed, so old bills can still be edited after
 * the module is switched off. "main" is the same as no godown.
 */
export function checkLineGodowns(
  db: Pick<GodownBooks, "godowns" | "firmFeatures">,
  lines: InvoiceLine[],
  inward: boolean,
  previous: InvoiceLine[] = [],
): InvoiceLine[] {
  const known = new Set(previous.map((l) => l.godownId).filter(Boolean));
  return lines.map((line) => {
    if (!line.godownId || line.godownId === MAIN_GODOWN) {
      const { godownId: _g, ...rest } = line;
      void _g;
      return rest;
    }
    if (known.has(line.godownId)) return line;
    if (!godownsOn(db)) throw new FeatureOffError("godowns");
    const godown = db.godowns?.find((g) => g.id === line.godownId);
    if (!godown) throw new Error("Pick a godown.");
    if (inward && !godown.active)
      throw new Error(`${godown.name} is switched off. Pick another godown.`);
    return line;
  });
}

export interface GodownStockRow {
  /** The godown's id, or "main". */
  godownId: string;
  godownName: string;
  itemId: ID;
  itemName: string;
  unit: string;
  group: string;
  qty: number;
  /** At FIFO cost: each lot's value shared by quantity between its godowns. */
  value: number;
  /** The item's minimum stock for this godown, when one is set. */
  minimum?: number;
  low: boolean;
}

/** Each lot's value shared over its godowns by quantity; the last share takes the rounding. */
function lotShares(lot: {
  qty: number;
  value: number;
  godowns?: Record<string, number>;
}) {
  const entries = Object.entries(lot.godowns ?? { [MAIN_GODOWN]: lot.qty });
  let given = 0;
  return entries.map(([key, qty], index) => {
    const value =
      index === entries.length - 1 || lot.qty <= 0
        ? lot.value - given
        : Math.round((lot.value * qty) / lot.qty);
    given += value;
    return { key, qty, value };
  });
}

/**
 * Stock of each item in each godown on `asOf` (doc 37, T32), with per-godown
 * minimum levels: a godown with a minimum set shows even when it holds none.
 */
export function godownStock(
  items: Item[],
  vouchers: Voucher[],
  godowns: Godown[] | undefined,
  asOf?: ISODate,
): GodownStockRow[] {
  const goods = items.filter(tracksStock);
  const lots = stockLotsFor(goods, vouchers, asOf);
  const rows: GodownStockRow[] = [];
  goods.forEach((item, index) => {
    const by = new Map<string, { qty: number; value: number }>();
    for (const lot of lots[index])
      for (const share of lotShares(lot)) {
        // Stock with job workers (doc 37, T41) has its own report.
        if (isJobWorkerKey(share.key)) continue;
        const row = by.get(share.key) ?? { qty: 0, value: 0 };
        row.qty = quantity(row.qty + share.qty);
        row.value += share.value;
        by.set(share.key, row);
      }
    for (const [key, level] of Object.entries(item.godownLevels ?? {}))
      if (level > 0 && !by.has(key)) by.set(key, { qty: 0, value: 0 });
    for (const [key, total] of by) {
      if (!total.qty && !item.godownLevels?.[key]) continue;
      const minimum = item.godownLevels?.[key] || undefined;
      rows.push({
        godownId: key,
        godownName: godownName(godowns, key),
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        group: item.group,
        qty: total.qty,
        value: total.value,
        ...(minimum ? { minimum } : {}),
        low: !!minimum && total.qty < minimum,
      });
    }
  });
  const order = (key: string) =>
    key === MAIN_GODOWN ? "" : godownName(godowns, key);
  return rows.sort(
    (a, b) =>
      order(a.godownId).localeCompare(order(b.godownId)) ||
      a.itemName.localeCompare(b.itemName),
  );
}

/**
 * Why the godowns module can't be switched off now: stock still sits outside
 * the main godown. With the module off every bill uses the main godown, so
 * that stock could not be sold until it is moved back.
 */
export function godownSwitchOffBlocker(
  db: Pick<GodownBooks, "items" | "vouchers" | "godowns">,
): string | null {
  const away = godownStock(db.items, db.vouchers, db.godowns).find(
    (row) => row.godownId !== MAIN_GODOWN && row.qty !== 0,
  );
  return away
    ? `${away.godownName} still holds ${away.qty} ${away.unit} of ${away.itemName}. Move stock back to the ${MAIN_GODOWN_NAME.toLowerCase()} before switching godowns off.`
    : null;
}

/**
 * Why a module can't be switched off now (doc 37, T32/T33): godowns while
 * stock sits outside the main godown. Null when the change is allowed.
 */
export function featureSwitchOffBlocker(
  db: Pick<GodownBooks, "items" | "vouchers" | "godowns">,
  before: Partial<Record<string, unknown>> | null | undefined,
  after: Partial<Record<string, unknown>>,
): string | null {
  if (featureOn(before, "godowns") && !featureOn(after, "godowns")) {
    const blocked = godownSwitchOffBlocker(db);
    if (blocked) return blocked;
  }
  if (featureOn(before, "serials") && !featureOn(after, "serials"))
    return serialSwitchOffBlocker(db.items);
  // Job work (doc 37, T41): with the module off, stock with a job worker couldn't come back.
  if (featureOn(before, "jobWork") && !featureOn(after, "jobWork")) {
    const away = stockLotsFor(db.items.filter(tracksStock), db.vouchers)
      .flat()
      .find((lot) =>
        Object.entries(lot.godowns ?? {}).some(
          ([key, qty]) => isJobWorkerKey(key) && qty !== 0,
        ),
      );
    if (away)
      return "Some of your stock is still with a job worker. Receive it back before switching job work off.";
  }
  return null;
}

/**
 * Lots to move (doc 37, T32/T41): each line's quantity oldest first from
 * `from` as stock stood on `date` (or the lot chosen), or the serials named.
 * `place` names `from` in messages.
 */
export function pickTransferLines(
  db: GodownBooks,
  wanted: StockTransferInput["lines"],
  date: ISODate,
  from: string,
  to: string,
  place: string,
): StockTransferLine[] {
  if (!wanted.length) throw new Error("Add at least one item to move.");
  const items = wanted.map((line) => {
    const item = db.items.find((i) => i.id === line.itemId);
    if (!item) throw new Error("Item not found.");
    if (!tracksStock(item))
      throw new Error(`${item.name} is a service; it holds no stock.`);
    if (!(line.qty > 0) || !isStoredQuantity(line.qty))
      throw new Error("Enter a quantity above 0 with at most 3 decimals.");
    return item;
  });
  const unique = [...new Map(items.map((i) => [i.id, i])).values()];
  const pool = stockLotsFor(unique, db.vouchers, date).flat();
  const lines: StockTransferLine[] = [];
  wanted.forEach((line, index) => {
    const item = items[index];
    // Serial-tracked goods move by serial number (doc 37, T33).
    const serials = cleanSerials(line.serials);
    if (serials.length && !needsSerials(db, item))
      throw new Error(`${item.name} doesn't track serial numbers.`);
    if (needsSerials(db, item) && serials.length !== line.qty)
      throw new Error(
        `List ${line.qty} serial number${line.qty === 1 ? "" : "s"} of ${item.name} to move (${serials.length} given).`,
      );
    for (const serial of serials) {
      const lot = pool.find(
        (l) =>
          l.itemId === item.id &&
          (!line.lotId || l.id === line.lotId) &&
          l.serials?.[serial] === from,
      );
      if (!lot)
        throw new Error(`Serial ${serial} is not in ${place} on this date.`);
      const godowns = lot.godowns ?? { [MAIN_GODOWN]: lot.qty };
      godowns[from] = quantity((godowns[from] ?? 0) - 1);
      godowns[to] = quantity((godowns[to] ?? 0) + 1);
      lot.godowns = godowns;
      lot.serials![serial] = to;
      const same = lines.find(
        (l) => l.itemId === item.id && l.lotId === lot.id,
      );
      if (same) {
        same.qty = quantity(same.qty + 1);
        same.serials = [...(same.serials ?? []), serial];
      } else
        lines.push({
          itemId: item.id,
          lotId: lot.id,
          qty: 1,
          serials: [serial],
        });
    }
    if (serials.length) return;
    const lots = pool.filter(
      (lot) =>
        lot.itemId === item.id &&
        (!line.lotId || lot.id === line.lotId) &&
        lotQtyIn(lot, from) > 0,
    );
    const available = quantity(lots.reduce((s, l) => s + lotQtyIn(l, from), 0));
    if (line.qty > available)
      throw new Error(
        `Only ${available} ${item.unit} of ${item.name} ${line.lotId ? "in this batch are" : "are"} in ${place} on this date.`,
      );
    let left = line.qty;
    for (const lot of lots) {
      if (left <= 0) break;
      const qty = quantity(Math.min(left, lotQtyIn(lot, from)));
      const godowns = lot.godowns ?? { [MAIN_GODOWN]: lot.qty };
      godowns[from] = quantity((godowns[from] ?? 0) - qty);
      godowns[to] = quantity((godowns[to] ?? 0) + qty);
      lot.godowns = godowns;
      const same = lines.find(
        (l) => l.itemId === item.id && l.lotId === lot.id,
      );
      if (same) same.qty = quantity(same.qty + qty);
      else lines.push({ itemId: item.id, lotId: lot.id, qty });
      left = quantity(left - qty);
    }
  });
  return lines;
}

export interface StockTransferInput {
  date: ISODate;
  /** Missing or "main" = the main godown. */
  fromGodownId?: ID;
  toGodownId?: ID;
  /** Without `lotId`, stock moves oldest first from the source godown. */
  lines: { itemId: ID; qty: number; lotId?: string; serials?: string[] }[];
  reason?: string;
}

/**
 * The lots a transfer moves (doc 37, T32): each line's quantity, oldest stock
 * first from the source godown as it stood on the date (or the lot chosen).
 * Value moves at cost with the lot; nothing is posted to the ledger.
 */
export function prepareStockTransfer(
  db: GodownBooks,
  input: StockTransferInput,
): StockTransfer {
  if (!godownsOn(db)) throw new FeatureOffError("godowns");
  const from = godownKey(input.fromGodownId);
  const to = godownKey(input.toGodownId);
  if (from === to) throw new Error("Pick two different godowns.");
  for (const key of [from, to]) {
    if (key === MAIN_GODOWN) continue;
    const godown = db.godowns?.find((g) => g.id === key);
    if (!godown) throw new Error("Pick a godown.");
    if (key === to && !godown.active)
      throw new Error(`${godown.name} is switched off. Pick another godown.`);
  }
  const lines = pickTransferLines(
    db,
    input.lines,
    input.date,
    from,
    to,
    godownName(db.godowns, from),
  );
  const reason = input.reason?.trim().slice(0, 300);
  return {
    ...(from !== MAIN_GODOWN ? { fromGodownId: from } : {}),
    ...(to !== MAIN_GODOWN ? { toGodownId: to } : {}),
    lines,
    ...(reason ? { reason } : {}),
  };
}

/** One row of the transfers register. */
export interface StockTransferRow {
  voucherId: ID;
  number: string;
  date: ISODate;
  from: string;
  to: string;
  /** "2 items" or the item's name and quantity. */
  summary: string;
  reason?: string;
}

/** Posted stock transfers, newest first. */
export function stockTransferRows(
  vouchers: Voucher[],
  items: Item[],
  godowns: Godown[] | undefined,
): StockTransferRow[] {
  return vouchers
    .filter((v) => v.stockTransfer && !v.jobWork && v.status === "posted")
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    )
    .map((v) => {
      const t = v.stockTransfer!;
      const byItem = new Map<string, number>();
      for (const l of t.lines)
        byItem.set(l.itemId, quantity((byItem.get(l.itemId) ?? 0) + l.qty));
      const [first] = [...byItem];
      const item = first && items.find((i) => i.id === first[0]);
      return {
        voucherId: v.id,
        number: v.number,
        date: v.date,
        from: godownName(godowns, t.fromGodownId),
        to: godownName(godowns, t.toGodownId),
        summary:
          byItem.size > 1
            ? `${byItem.size} items`
            : `${item?.name ?? "Item"} · ${first?.[1] ?? 0} ${item?.unit ?? ""}`.trim(),
        ...(t.reason ? { reason: t.reason } : {}),
      };
    });
}
