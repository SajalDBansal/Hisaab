/**
 * Serial / IMEI numbers (doc 37, T33). Items marked "track serial numbers"
 * list one serial per unit on purchases; sales, challans, returns, transfers
 * and stock corrections name the units they move. Serials are kept on the
 * lines that move them; a lot's serials in stock come from replaying the books
 * (see stockLots), and a serial is unique per firm and item.
 */
import { FeatureOffError, featureOn } from "../features";
import type { Godown, ID, InvoiceLine, Item, Voucher } from "../types";
import { godownName } from "./godowns";
import {
  godownKey,
  stockLotsFor,
  type SerialEvent,
  type SerialWatch,
} from "./stockLots";
import { baseQty, tracksStock } from "./stockInputs";

export const serialsOn = (db: {
  firmFeatures?: { features: Partial<Record<string, boolean>> };
}) => featureOn(db.firmFeatures?.features, "serials");

/** Does this item need a serial per unit right now? */
export const needsSerials = (
  db: { firmFeatures?: { features: Partial<Record<string, boolean>> } },
  item: Item | undefined,
) => !!item?.trackSerials && tracksStock(item) && serialsOn(db);

/** Serials as saved: trimmed, empty ones dropped; a serial listed twice is refused. */
export function cleanSerials(serials: string[] | undefined): string[] {
  const out: string[] = [];
  for (const raw of serials ?? []) {
    const serial = raw.trim();
    if (!serial) continue;
    if (serial.length > 40)
      throw new Error("Use at most 40 characters for a serial number.");
    if (out.includes(serial))
      throw new Error(`Serial ${serial} is listed twice.`);
    out.push(serial);
  }
  return out;
}

/** "SN1, SN2" or one per line, as typed or scanned. */
export const parseSerials = (text: string) =>
  text
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

type SerialBooks = {
  items: Item[];
  firmFeatures?: { features: Partial<Record<string, boolean>> };
};

/**
 * The serials of a bill's lines (doc 37, T33). With the module on, a
 * serial-tracked item lists exactly one serial per unit when `required`;
 * other items list none. With it off, serials already on the saved bill stay
 * (`previous`) and new ones are refused.
 */
export function checkLineSerials(
  db: SerialBooks,
  lines: InvoiceLine[],
  required: boolean,
  previous: InvoiceLine[] = [],
): InvoiceLine[] {
  const on = serialsOn(db);
  const seen = new Map<string, Set<string>>();
  return lines.map((line) => {
    const item = db.items.find((i) => i.id === line.itemId);
    const serials = cleanSerials(line.serials);
    const { serials: _s, ...rest } = line;
    void _s;
    if (!on) {
      if (!serials.length) return rest;
      const saved = new Set(
        previous
          .filter((p) => p.itemId === line.itemId)
          .flatMap((p) => p.serials ?? []),
      );
      if (serials.every((s) => saved.has(s))) return { ...rest, serials };
      throw new FeatureOffError("serials");
    }
    if (!needsSerials(db, item)) {
      if (serials.length)
        throw new Error(
          `${item?.name ?? "This item"} doesn't track serial numbers.`,
        );
      return rest;
    }
    const mine = seen.get(line.itemId) ?? new Set<string>();
    for (const s of serials) {
      if (mine.has(s)) throw new Error(`Serial ${s} is listed twice.`);
      mine.add(s);
    }
    seen.set(line.itemId, mine);
    if (required && !line.stockFulfilledById) {
      const qty = baseQty(line);
      if (!Number.isInteger(qty))
        throw new Error(
          `${item!.name} is counted by serial number: use whole units.`,
        );
      if (serials.length !== qty)
        throw new Error(
          `List ${qty} serial number${qty === 1 ? "" : "s"} for ${item!.name} (${serials.length} given).`,
        );
    }
    return serials.length ? { ...rest, serials } : rest;
  });
}

/** Items a voucher moves stock of. */
function itemsOf(v: Voucher) {
  return new Set([
    ...(v.lines ?? []).map((l) => l.itemId),
    ...(v.stockTransfer?.lines ?? []).map((l) => l.itemId),
    ...(v.inventoryAdjustment ? [v.inventoryAdjustment.itemId] : []),
  ]);
}

/**
 * Replays the serials of the items `voucher` touches and refuses the first
 * problem it causes: a serial not in stock where it leaves from, bought twice,
 * or returned that wasn't sold on the bill.
 */
export function assertSerials(
  items: Item[],
  vouchers: Voucher[],
  voucher: Voucher,
) {
  const touched = itemsOf(voucher);
  const tracked = items.filter(
    (i) =>
      touched.has(i.id) &&
      vouchers.some(
        (v) =>
          [...(v.lines ?? []), ...(v.stockTransfer?.lines ?? [])].some(
            (l) => l.itemId === i.id && l.serials?.length,
          ) || !!v.inventoryAdjustment?.serials?.length,
      ),
  );
  if (!tracked.length) return;
  const watch: SerialWatch = { issues: [], trail: [] };
  stockLotsFor(tracked, vouchers, undefined, undefined, watch);
  const issue = watch.issues.find((i) => i.voucherId === voucher.id);
  if (issue) throw new Error(issue.message);
}

/** Every problem in the books' serials (restore checks). */
export function serialIssues(items: Item[], vouchers: Voucher[]) {
  const watch: SerialWatch = { issues: [], trail: [] };
  stockLotsFor(items, vouchers, undefined, undefined, watch);
  return watch.issues;
}

export interface SerialRow {
  itemId: ID;
  itemName: string;
  serial: string;
  /** In stock, or where it last went. */
  status: "in-stock" | "sold" | "out" | "returned-to-supplier";
  /** The godown holding it while in stock. */
  godownId?: string;
  godownName?: string;
  lotId: string;
  /** Every movement, oldest first. */
  history: (SerialEvent & { godownName: string })[];
}

const STATUS: Record<string, SerialRow["status"]> = {
  sale: "sold",
  "delivery-note": "out",
  "debit-note": "returned-to-supplier",
  adjustment: "out",
};

/**
 * Serial-wise report (doc 37, T33): where each serial is now and its history.
 * `search` matches part of the serial (or the item's name), any case.
 */
export function serialReport(
  items: Item[],
  vouchers: Voucher[],
  godowns: Godown[] | undefined,
  search = "",
): SerialRow[] {
  const watch: SerialWatch = { issues: [], trail: [] };
  const goods = items.filter(tracksStock);
  const lots = stockLotsFor(goods, vouchers, undefined, undefined, watch);
  const inStock = new Map<string, { godown: string; lot: string }>();
  goods.forEach((item, index) => {
    for (const lot of lots[index])
      for (const [serial, godown] of Object.entries(lot.serials ?? {}))
        inStock.set(`${item.id}|${serial}`, { godown, lot: lot.id });
  });
  const q = search.trim().toLowerCase();
  const rows = new Map<string, SerialRow>();
  for (const e of watch.trail) {
    const item = goods.find((i) => i.id === e.itemId);
    if (!item) continue;
    if (
      q &&
      !e.serial.toLowerCase().includes(q) &&
      !item.name.toLowerCase().includes(q)
    )
      continue;
    const key = `${e.itemId}|${e.serial}`;
    const row = rows.get(key) ?? {
      itemId: item.id,
      itemName: item.name,
      serial: e.serial,
      status: "in-stock" as const,
      lotId: e.lotId,
      history: [],
    };
    row.history.push({ ...e, godownName: godownName(godowns, e.godownId) });
    row.lotId = e.lotId;
    if (e.direction === "out") row.status = STATUS[e.type] ?? "out";
    rows.set(key, row);
  }
  return [...rows.values()]
    .map((row) => {
      const held = inStock.get(`${row.itemId}|${row.serial}`);
      return held
        ? {
            ...row,
            status: "in-stock" as const,
            godownId: held.godown,
            godownName: godownName(godowns, held.godown),
            lotId: held.lot,
          }
        : row;
    })
    .sort(
      (a, b) =>
        a.itemName.localeCompare(b.itemName) ||
        a.serial.localeCompare(b.serial),
    );
}

/** Serials in stock of one item (in one godown when given), oldest first, for picking on a sale. */
export function serialsInStock(
  lots: { itemId: string; serials?: Record<string, string> }[],
  itemId: string,
  godownId?: string,
) {
  const key = godownKey(godownId);
  return lots
    .filter((l) => l.itemId === itemId)
    .flatMap((l) =>
      Object.entries(l.serials ?? {})
        .filter(([, at]) => at === key)
        .map(([serial]) => serial),
    );
}

/** Why an item can't start tracking serials: it must have no stock in hand. */
export function trackSerialsBlocker(
  db: SerialBooks & { vouchers: Voucher[] },
  item: Item | undefined,
  next: { trackSerials?: boolean; openingStock: number; kind?: string },
): string | null {
  if (!next.trackSerials || item?.trackSerials) return null;
  if (!serialsOn(db))
    return "Serial numbers are switched off. Turn them on in Settings → Features.";
  if (next.kind === "service") return "Services have no serial numbers.";
  if (next.openingStock > 0)
    return "An item tracking serial numbers starts with no opening stock: buy the units in with their serial numbers.";
  if (item) {
    const [lots] = stockLotsFor([item], db.vouchers);
    if (lots.some((l) => l.qty > 0))
      return "This item has stock in hand without serial numbers. Track serials once its stock is sold out.";
  }
  return null;
}

/** Why the serials module can't be switched off: items still track serials. */
export function serialSwitchOffBlocker(items: Item[]): string | null {
  const tracked = items.filter((i) => i.trackSerials);
  if (!tracked.length) return null;
  const names = tracked
    .slice(0, 3)
    .map((i) => i.name)
    .join(", ");
  return `Turn off "Track serial numbers" on ${names}${tracked.length > 3 ? " and others" : ""} before switching serial numbers off.`;
}
