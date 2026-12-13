/**
 * Manufacturing (doc 37, T40): bills of materials and production entries.
 * A production consumes components oldest first (FIFO, at cost) from one
 * godown and makes a finished lot valued at exactly what they cost, so stock
 * value only moves between items and nothing is posted to the ledger, like a
 * stock transfer. Labour and overheads stay expenses where they were booked.
 * Serial-tracked items can't be produced or used as components.
 */
import { FeatureOffError, featureOn } from "../features";
import { isStoredQuantity } from "../precision";
import type {
  BookScope,
  Bom,
  BomComponent,
  Godown,
  ID,
  ISODate,
  Item,
  Paise,
  Party,
  Production,
  ProductionComponent,
  Voucher,
} from "../types";
import { godownName } from "./godowns";
import { gstModeOf } from "./gstMode";
import {
  godownKey,
  jobWorkerKey,
  lotQtyIn,
  productionLotId,
  stockLotsFor,
} from "./stockLots";
import { tracksStock } from "./stockInputs";

const quantity = (n: number) => Math.round(n * 1000) / 1000;

/** The books a manufacturing rule needs. */
export interface ManufacturingBooks {
  firm: Parameters<typeof gstModeOf>[0];
  items: Item[];
  vouchers: Voucher[];
  boms?: Bom[];
  godowns?: Godown[];
  parties?: Party[];
  firmFeatures?: { features: Partial<Record<string, boolean>> };
}

export interface BomInput {
  itemId: ID;
  outputQty: number;
  components: BomComponent[];
  note?: string;
  active: boolean;
}

/** Goods that can go through production: stock items without serial numbers. */
function producible(items: Item[], id: ID, role: "finished" | "component") {
  const item = items.find((i) => i.id === id);
  if (!item) throw new Error("Item not found.");
  if (!tracksStock(item))
    throw new Error(`${item.name} is a service; it holds no stock.`);
  if (item.trackSerials)
    throw new Error(
      `${item.name} tracks serial numbers, so it can't be ${role === "finished" ? "produced" : "used as a component"}.`,
    );
  return item;
}

const checkQty = (qty: number, what: string) => {
  if (!(qty > 0) || !isStoredQuantity(qty))
    throw new Error(`Enter ${what} above 0 with at most 3 decimals.`);
};

/** A BOM as saved: one per finished item, each component once, never the item itself. */
export function cleanBom(
  items: Item[],
  input: BomInput,
  existing: Bom[],
  id?: ID,
): BomInput {
  const item = producible(items, input.itemId, "finished");
  if (existing.some((b) => b.id !== id && b.itemId === item.id))
    throw new Error(`${item.name} already has a bill of materials.`);
  checkQty(input.outputQty, "the output quantity");
  if (!input.components.length) throw new Error("Add at least one component.");
  const seen = new Set<string>();
  const components = input.components.map((c) => {
    const part = producible(items, c.itemId, "component");
    if (part.id === item.id)
      throw new Error(`${item.name} can't be a component of itself.`);
    if (seen.has(part.id))
      throw new Error(`${part.name} is listed twice. Add the quantities.`);
    seen.add(part.id);
    checkQty(c.qty, `the quantity of ${part.name}`);
    const wastage = c.wastagePct ?? 0;
    if (
      !(wastage >= 0 && wastage <= 100) ||
      Math.round(wastage * 100) !== wastage * 100
    )
      throw new Error(
        "Wastage is a percentage from 0 to 100, at most 2 decimals.",
      );
    return {
      itemId: part.id,
      qty: c.qty,
      ...(wastage ? { wastagePct: wastage } : {}),
    };
  });
  const note = input.note?.trim().slice(0, 300);
  return {
    itemId: item.id,
    outputQty: input.outputQty,
    components,
    ...(note ? { note } : {}),
    active: input.active,
  };
}

/** Components to make `qty` units by a BOM, wastage included. */
export function bomComponentsFor(
  bom: Pick<Bom, "outputQty" | "components">,
  qty: number,
): { itemId: ID; qty: number }[] {
  return bom.components.map((c) => ({
    itemId: c.itemId,
    qty: quantity(
      ((c.qty * qty) / bom.outputQty) * (1 + (c.wastagePct ?? 0) / 100),
    ),
  }));
}

export interface ProductionInput {
  date: ISODate;
  /** The finished item and units made (base unit). */
  itemId: ID;
  qty: number;
  /** Missing or "main" = the main godown. */
  godownId?: ID;
  /** Without components, the item's BOM gives them. */
  bomId?: ID;
  components?: { itemId: ID; qty: number }[];
  bookScope?: BookScope;
  note?: string;
}

/**
 * What a production consumes and makes: each component's quantity taken
 * oldest first from the godown (or job worker, doc 37 T41) as stock stood on
 * the date, and a finished lot at their total cost.
 */
export function prepareProduction(
  db: ManufacturingBooks,
  input: ProductionInput,
  jobWorkerId?: ID,
): Production {
  if (!jobWorkerId && !featureOn(db.firmFeatures?.features, "manufacturing"))
    throw new FeatureOffError("manufacturing");
  const item = producible(db.items, input.itemId, "finished");
  checkQty(input.qty, "the quantity made");
  const godownId = input.godownId === "main" ? undefined : input.godownId;
  if (godownId) {
    const godown = db.godowns?.find((g) => g.id === godownId);
    if (!godown) throw new Error("Pick a godown.");
    if (!featureOn(db.firmFeatures?.features, "godowns"))
      throw new FeatureOffError("godowns");
    if (!godown.active)
      throw new Error(`${godown.name} is switched off. Pick another godown.`);
  }
  const bom = input.bomId
    ? db.boms?.find((b) => b.id === input.bomId)
    : db.boms?.find((b) => b.itemId === item.id && b.active);
  if (input.bomId && (!bom || bom.itemId !== item.id))
    throw new Error("This bill of materials isn't for this item.");
  const wanted =
    input.components ?? (bom ? bomComponentsFor(bom, input.qty) : undefined);
  if (!wanted?.length)
    throw new Error(
      `Add a bill of materials for ${item.name} or list the components used.`,
    );
  const merged = new Map<string, number>();
  for (const c of wanted) {
    const part = producible(db.items, c.itemId, "component");
    if (part.id === item.id)
      throw new Error(`${item.name} can't be a component of itself.`);
    checkQty(c.qty, `the quantity of ${part.name}`);
    merged.set(part.id, quantity((merged.get(part.id) ?? 0) + c.qty));
  }
  const scope: BookScope =
    input.bookScope ?? (gstModeOf(db.firm) === "off" ? "nongst" : "gst");
  const from = jobWorkerId ? jobWorkerKey(jobWorkerId) : godownKey(godownId);
  const place = jobWorkerId
    ? (db.parties?.find((p) => p.id === jobWorkerId)?.name ?? "the job worker")
    : godownName(db.godowns, godownId);
  const parts = [...merged.keys()].map((id) =>
    db.items.find((i) => i.id === id)!,
  );
  const pool = stockLotsFor(parts, db.vouchers, input.date);
  const components: ProductionComponent[] = [];
  parts.forEach((part, index) => {
    const need = merged.get(part.id)!;
    const lots = pool[index].filter(
      (l) => l.bookScope === scope && lotQtyIn(l, from) > 0,
    );
    const available = quantity(lots.reduce((s, l) => s + lotQtyIn(l, from), 0));
    if (need > available)
      throw new Error(
        `Only ${available} ${part.unit} of ${part.name} ${jobWorkerId ? "are with" : "are in"} ${place}${scope === "nongst" ? " (non-GST stock)" : ""} on this date; ${need} needed.`,
      );
    let left = need;
    for (const lot of lots) {
      if (left <= 0) break;
      const qty = quantity(Math.min(left, lotQtyIn(lot, from)));
      const stockCost =
        qty === lot.qty ? lot.value : Math.round(qty * lot.unitCost);
      components.push({ itemId: part.id, lotId: lot.id, qty, stockCost });
      left = quantity(left - qty);
    }
  });
  const note = input.note?.trim().slice(0, 300);
  return {
    itemId: item.id,
    qty: input.qty,
    stockCost: components.reduce((s, c) => s + c.stockCost, 0),
    bookScope: scope,
    ...(godownId ? { godownId } : {}),
    ...(jobWorkerId ? { jobWorkerId } : {}),
    ...(bom && !input.components
      ? { bomId: bom.id }
      : input.bomId
        ? { bomId: input.bomId }
        : {}),
    components,
    ...(note ? { note } : {}),
  };
}

/** Why a production can't be cancelled: its goods were sold, moved or counted. */
export function productionCancelBlocker(
  items: Item[],
  vouchers: Voucher[],
  v: Voucher,
): string | null {
  const p = v.production;
  if (!p || v.status !== "posted") return null;
  const item = items.find((i) => i.id === p.itemId);
  if (!item) return null;
  const lot = stockLotsFor([item], vouchers)[0].find(
    (l) => l.id === productionLotId(v),
  );
  return lot && (lot.qty !== p.qty || lot.minimumQty < p.qty)
    ? "Goods made by this entry are already used. Cancel the entries that use them first."
    : null;
}

export interface ProductionRow {
  voucherId: ID;
  number: string;
  date: ISODate;
  itemId: ID;
  itemName: string;
  unit: string;
  qty: number;
  /** The finished goods' value at the components' FIFO cost. */
  stockCost: Paise;
  unitCost: number;
  godownName: string;
  /** "3 components" or the job worker the goods came from. */
  summary: string;
  jobWorkerId?: ID;
}

/** Posted production entries, newest first (the production register). */
export function productionRows(
  vouchers: Voucher[],
  items: Item[],
  godowns: Godown[] | undefined,
  parties: Pick<Party, "id" | "name">[] = [],
): ProductionRow[] {
  return vouchers
    .filter((v) => v.production && v.status === "posted")
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    )
    .map((v) => {
      const p = v.production!;
      const item = items.find((i) => i.id === p.itemId);
      const count = new Set(p.components.map((c) => c.itemId)).size;
      const worker = p.jobWorkerId
        ? parties.find((x) => x.id === p.jobWorkerId)?.name
        : undefined;
      return {
        voucherId: v.id,
        number: v.number,
        date: v.date,
        itemId: p.itemId,
        itemName: item?.name ?? "Item",
        unit: item?.unit ?? "",
        qty: p.qty,
        stockCost: p.stockCost,
        unitCost: p.qty ? Math.round(p.stockCost / p.qty) : 0,
        godownName: godownName(godowns, p.godownId),
        summary: p.jobWorkerId
          ? `Job work by ${worker ?? "a job worker"}`
          : `${count} component${count === 1 ? "" : "s"}`,
        ...(p.jobWorkerId ? { jobWorkerId: p.jobWorkerId } : {}),
      };
    });
}

export interface BomCostLine {
  itemId: ID;
  itemName: string;
  unit: string;
  /** Per the BOM's output quantity, wastage included. */
  qty: number;
  wastagePct: number;
  unitCost: number;
  stockCost: Paise;
  /** Less than `qty` in stock: the rest is valued at the latest cost. */
  short: boolean;
}

export interface BomCostSheet {
  bomId: ID;
  itemId: ID;
  itemName: string;
  unit: string;
  outputQty: number;
  lines: BomCostLine[];
  /** All components for the output quantity. */
  stockCost: Paise;
  /** Per unit of the finished item. */
  unitCost: number;
}

/**
 * What a BOM costs today: each component at the FIFO cost of the stock in
 * hand that a production would use now (all godowns), anything beyond the
 * stock at the latest lot's cost (or the purchase price).
 */
export function bomCostSheet(
  items: Item[],
  vouchers: Voucher[],
  bom: Bom,
  asOf?: ISODate,
): BomCostSheet {
  const item = items.find((i) => i.id === bom.itemId);
  const needs = bomComponentsFor(bom, bom.outputQty);
  const parts = needs.map((n) => items.find((i) => i.id === n.itemId));
  const known = parts.filter((p): p is Item => !!p);
  const pools = stockLotsFor(known, vouchers, asOf);
  const lines = needs.map((need, index): BomCostLine => {
    const part = parts[index];
    const lots = part ? pools[known.indexOf(part)] : [];
    let left = need.qty;
    let cost = 0;
    for (const lot of lots) {
      if (left <= 0 || lot.qty <= 0) continue;
      const qty = quantity(Math.min(left, lot.qty));
      cost += qty === lot.qty ? lot.value : Math.round(qty * lot.unitCost);
      left = quantity(left - qty);
    }
    const latest = [...lots].reverse().find((l) => l.unitCost > 0)?.unitCost;
    if (left > 0)
      cost += Math.round(left * (latest ?? part?.purchasePrice ?? 0));
    return {
      itemId: need.itemId,
      itemName: part?.name ?? "Removed item",
      unit: part?.unit ?? "",
      qty: need.qty,
      wastagePct:
        bom.components.find((c) => c.itemId === need.itemId)?.wastagePct ?? 0,
      unitCost: need.qty ? Math.round(cost / need.qty) : 0,
      stockCost: cost,
      short: left > 0,
    };
  });
  const stockCost = lines.reduce((s, l) => s + l.stockCost, 0);
  return {
    bomId: bom.id,
    itemId: bom.itemId,
    itemName: item?.name ?? "Removed item",
    unit: item?.unit ?? "",
    outputQty: bom.outputQty,
    lines,
    stockCost,
    unitCost: Math.round(stockCost / bom.outputQty),
  };
}
