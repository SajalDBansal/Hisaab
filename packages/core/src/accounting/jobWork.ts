/**
 * Job work (doc 37, T41). Inventory only: nothing is posted, and under CGST
 * s.143 sending inputs to a job worker is not a supply, so no tax arises.
 *
 * Out (you are the principal): material sent to a job worker stays yours.
 * It moves, at cost, to the job worker's place (`jw:<partyId>` in the lots),
 * so it is in your stock value but can't be sold from a godown. Receiving
 * back moves material home again, or turns it into the processed goods: a
 * production at the job worker consuming what was sent (FIFO, at cost).
 *
 * In (you are the job worker): the principal's material is not your stock;
 * receipts and returns are kept as quantities only. A return names the
 * material it gives back (held = received less returned) and the goods
 * delivered with it.
 *
 * Orders say what is to be sent and what should come back; the outstanding
 * report compares them with the entries made against each order.
 */
import { FeatureOffError, featureOn } from "../features";
import { isStoredQuantity } from "../precision";
import type {
  ID,
  ISODate,
  Item,
  JobWork,
  JobWorkLine,
  Party,
  Production,
  StockTransfer,
  Voucher,
} from "../types";
import { godownName, pickTransferLines, type GodownBooks } from "./godowns";
import { prepareProduction, type ManufacturingBooks } from "./manufacturing";
import { isJobWorkerKey, MAIN_GODOWN, stockLotsFor } from "./stockLots";
import { tracksStock } from "./stockInputs";

const quantity = (n: number) => Math.round(n * 1000) / 1000;

export type JobWorkBooks = GodownBooks &
  ManufacturingBooks & { parties: Party[] };

export interface JobWorkOrderInput {
  date: ISODate;
  side: "out" | "in";
  partyId: ID;
  /** Out: material to send; in: material the principal will send. */
  lines: JobWorkLine[];
  /** Out: goods to come back; in: goods to deliver. Missing = the material itself. */
  output?: JobWorkLine[];
  dueDate?: ISODate;
  note?: string;
}

export interface JobWorkMoveInput {
  date: ISODate;
  kind: "send" | "receive";
  side: "out" | "in";
  partyId: ID;
  orderId?: ID;
  /** Out: your godown the material leaves from or comes back to. */
  godownId?: ID;
  /** Material sent, or (receive) material back unprocessed. Serials for tracked goods (out). */
  lines?: (JobWorkLine & { serials?: string[] })[];
  /** Out, receive: processed goods made by the job worker from material sent. */
  made?: { itemId: ID; qty: number; components: JobWorkLine[] };
  /** In, send: the processed goods delivered with (or made from) the material returned. */
  output?: JobWorkLine[];
  note?: string;
}

/** A job work entry as stored: the meta and the stock it moves (out side only). */
export interface PreparedJobWork {
  jobWork: JobWork;
  stockTransfer?: StockTransfer;
  production?: Production;
  narration: string;
}

export const jobWorkOn = (db: Pick<GodownBooks, "firmFeatures">) =>
  featureOn(db.firmFeatures?.features, "jobWork");

function cleanLines(items: Item[], lines: JobWorkLine[] | undefined) {
  return (lines ?? []).map((line) => {
    const item = items.find((i) => i.id === line.itemId);
    if (!item) throw new Error("Item not found.");
    if (!tracksStock(item))
      throw new Error(`${item.name} is a service; it holds no stock.`);
    if (!(line.qty > 0) || !isStoredQuantity(line.qty))
      throw new Error(
        `Enter a quantity of ${item.name} above 0 with at most 3 decimals.`,
      );
    return { itemId: item.id, qty: line.qty };
  });
}

function partyOf(db: JobWorkBooks, id: ID) {
  const party = db.parties.find((p) => p.id === id);
  if (!party) throw new Error("Pick the job worker or principal.");
  return party;
}

const trimmed = (text?: string) => text?.trim().slice(0, 300) || undefined;

/** A job work order: what goes and what should come back. No stock moves. */
export function prepareJobWorkOrder(
  db: JobWorkBooks,
  input: JobWorkOrderInput,
): PreparedJobWork {
  if (!jobWorkOn(db)) throw new FeatureOffError("jobWork");
  const party = partyOf(db, input.partyId);
  const lines = cleanLines(db.items, input.lines);
  if (!lines.length) throw new Error("Add at least one item.");
  const output = cleanLines(db.items, input.output);
  if (input.dueDate && input.dueDate < input.date)
    throw new Error("The due date can't be before the order date.");
  const note = trimmed(input.note);
  return {
    jobWork: {
      kind: "order",
      side: input.side,
      partyId: party.id,
      lines,
      ...(output.length ? { output } : {}),
      ...(input.dueDate ? { dueDate: input.dueDate } : {}),
      ...(note ? { note } : {}),
    },
    narration:
      note ??
      `Job work order ${input.side === "out" ? "to" : "from"} ${party.name}`,
  };
}

/**
 * Material sent or received (doc 37, T41). Out side: a send moves lots from
 * your godown to the job worker oldest first; a receive moves them back
 * and/or makes the processed goods from them. In side: quantities only.
 */
export function prepareJobWorkMove(
  db: JobWorkBooks,
  input: JobWorkMoveInput,
): PreparedJobWork {
  if (!jobWorkOn(db)) throw new FeatureOffError("jobWork");
  const party = partyOf(db, input.partyId);
  if (input.orderId) {
    const order = db.vouchers.find((v) => v.id === input.orderId);
    if (
      !order?.jobWork ||
      order.jobWork.kind !== "order" ||
      order.status !== "posted"
    )
      throw new Error("Job work order not found.");
    if (order.jobWork.partyId !== party.id || order.jobWork.side !== input.side)
      throw new Error("This order is for another party or direction.");
    if (order.date > input.date)
      throw new Error("The entry can't be dated before its order.");
  }
  const lines = cleanLines(db.items, input.lines);
  const godownId = input.godownId === MAIN_GODOWN ? undefined : input.godownId;
  if (godownId) {
    const godown = db.godowns?.find((g) => g.id === godownId);
    if (!godown) throw new Error("Pick a godown.");
    if (!featureOn(db.firmFeatures?.features, "godowns"))
      throw new FeatureOffError("godowns");
    if (input.kind === "receive" && !godown.active)
      throw new Error(`${godown.name} is switched off. Pick another godown.`);
  }
  const note = trimmed(input.note);
  const words =
    input.kind === "send"
      ? `${input.side === "out" ? "Material sent to" : "Goods returned to"} ${party.name}`
      : `${input.side === "out" ? "Received back from" : "Material received from"} ${party.name}`;
  const base: JobWork = {
    kind: input.kind,
    side: input.side,
    partyId: party.id,
    ...(input.orderId ? { orderId: input.orderId } : {}),
    lines,
    ...(note ? { note } : {}),
  };
  if (input.side === "in") {
    if (input.made)
      throw new Error("Goods made for a principal are returned as a send.");
    const output = cleanLines(db.items, input.output);
    if (output.length && input.kind === "receive")
      throw new Error("Goods for the principal go back on a send.");
    if (!lines.length && !output.length)
      throw new Error("Add at least one item.");
    if (output.length) base.output = output;
    return { jobWork: base, narration: note ?? words };
  }
  if (input.output?.length)
    throw new Error(
      "Processed goods from a job worker come back as goods made.",
    );
  if (input.kind === "send" && input.made)
    throw new Error("Processed goods come back on a receive.");
  if (!lines.length && !input.made) throw new Error("Add at least one item.");
  const worker = `jw:${party.id}`;
  const stockTransfer: StockTransfer | undefined = lines.length
    ? {
        ...(input.kind === "send"
          ? {
              ...(godownId ? { fromGodownId: godownId } : {}),
              toJobWorkerId: party.id,
            }
          : {
              fromJobWorkerId: party.id,
              ...(godownId ? { toGodownId: godownId } : {}),
            }),
        lines: pickTransferLines(
          db,
          input.lines!,
          input.date,
          input.kind === "send" ? (godownId ?? MAIN_GODOWN) : worker,
          input.kind === "send" ? worker : (godownId ?? MAIN_GODOWN),
          input.kind === "send"
            ? godownName(db.godowns, godownId)
            : `stock with ${party.name}`,
        ),
      }
    : undefined;
  let production: Production | undefined;
  if (input.made) {
    // Made at the job worker from what is still there after this entry's returns.
    const trial: Voucher | undefined = stockTransfer && {
      id: "job-work-check",
      type: "journal",
      number: "",
      date: input.date,
      status: "posted",
      amount: 0,
      stockTransfer,
      createdAt: new Date().toISOString(),
    };
    production = prepareProduction(
      { ...db, vouchers: trial ? [...db.vouchers, trial] : db.vouchers },
      {
        date: input.date,
        itemId: input.made.itemId,
        qty: input.made.qty,
        godownId,
        components: input.made.components,
      },
      party.id,
    );
    base.output = [{ itemId: production.itemId, qty: production.qty }];
  }
  return {
    jobWork: base,
    ...(stockTransfer ? { stockTransfer } : {}),
    ...(production ? { production } : {}),
    narration: note ?? words,
  };
}

/** Why a job work order can't be cancelled: entries were made against it. */
export function jobWorkCancelBlocker(
  vouchers: Voucher[],
  v: Voucher,
): string | null {
  if (v.jobWork?.kind !== "order" || v.status !== "posted") return null;
  const linked = vouchers.filter(
    (x) => x.status === "posted" && x.jobWork?.orderId === v.id,
  );
  return linked.length
    ? `Entries are made against this order (${linked.map((x) => x.number).join(", ")}). Cancel them first.`
    : null;
}

export interface JobWorkStockRow {
  side: "out" | "in";
  partyId: ID;
  partyName: string;
  itemId: ID;
  itemName: string;
  unit: string;
  qty: number;
  /** Out: your stock with the job worker at FIFO cost; in: 0 (not yours). */
  stockCost: number;
}

/**
 * Stock with job workers (out: your material at their place, valued at FIFO
 * cost) and material held for principals (in: quantities received less
 * returned), on `asOf`.
 */
export function jobWorkStock(
  items: Item[],
  vouchers: Voucher[],
  parties: Pick<Party, "id" | "name">[],
  asOf?: ISODate,
): JobWorkStockRow[] {
  const goods = items.filter(tracksStock);
  const lots = stockLotsFor(goods, vouchers, asOf);
  const rows: JobWorkStockRow[] = [];
  const name = (id: string) =>
    parties.find((p) => p.id === id)?.name ?? "Removed party";
  goods.forEach((item, index) => {
    const by = new Map<string, { qty: number; value: number }>();
    for (const lot of lots[index])
      for (const [key, qty] of Object.entries(lot.godowns ?? {})) {
        if (!isJobWorkerKey(key) || !qty) continue;
        const row = by.get(key) ?? { qty: 0, value: 0 };
        row.qty = quantity(row.qty + qty);
        row.value += lot.qty ? Math.round((lot.value * qty) / lot.qty) : 0;
        by.set(key, row);
      }
    for (const [key, total] of by)
      if (total.qty)
        rows.push({
          side: "out",
          partyId: key.slice(3),
          partyName: name(key.slice(3)),
          itemId: item.id,
          itemName: item.name,
          unit: item.unit,
          qty: total.qty,
          stockCost: total.value,
        });
  });
  const held = new Map<string, number>();
  for (const v of vouchers) {
    const jw = v.jobWork;
    if (
      !jw ||
      jw.side !== "in" ||
      jw.kind === "order" ||
      v.status !== "posted" ||
      (asOf && v.date > asOf)
    )
      continue;
    for (const line of jw.lines) {
      const key = `${jw.partyId}|${line.itemId}`;
      held.set(
        key,
        quantity(
          (held.get(key) ?? 0) + (jw.kind === "receive" ? line.qty : -line.qty),
        ),
      );
    }
  }
  for (const [key, qty] of held) {
    if (!qty) continue;
    const [partyId, itemId] = key.split("|");
    const item = items.find((i) => i.id === itemId);
    rows.push({
      side: "in",
      partyId,
      partyName: name(partyId),
      itemId,
      itemName: item?.name ?? "Removed item",
      unit: item?.unit ?? "",
      qty,
      stockCost: 0,
    });
  }
  return rows.sort(
    (a, b) =>
      a.side.localeCompare(b.side) ||
      a.partyName.localeCompare(b.partyName) ||
      a.itemName.localeCompare(b.itemName),
  );
}

export interface JobWorkOrderLine {
  itemId: ID;
  itemName: string;
  unit: string;
  ordered: number;
  done: number;
  pending: number;
}

export interface JobWorkOrderRow {
  voucherId: ID;
  number: string;
  date: ISODate;
  dueDate?: ISODate;
  side: "out" | "in";
  partyId: ID;
  partyName: string;
  /** Material: sent (out) or received from the principal (in), against the order. */
  material: JobWorkOrderLine[];
  /** Goods back: received (out) or delivered to the principal (in). */
  goods: JobWorkOrderLine[];
  status: "open" | "done";
  overdue: boolean;
  note?: string;
}

/**
 * Job work orders with what was done against them (the outstanding report):
 * material moved and goods back, item by item. An order is done once every
 * expected item is back in full.
 */
export function jobWorkOrders(
  vouchers: Voucher[],
  items: Item[],
  parties: Pick<Party, "id" | "name">[],
  asOf: ISODate,
): JobWorkOrderRow[] {
  const item = (id: string) => items.find((i) => i.id === id);
  const linked = vouchers.filter(
    (v) => v.status === "posted" && v.jobWork?.orderId,
  );
  const sum = (rows: JobWorkLine[]) => {
    const by = new Map<string, number>();
    for (const r of rows)
      by.set(r.itemId, quantity((by.get(r.itemId) ?? 0) + r.qty));
    return by;
  };
  const compare = (
    ordered: JobWorkLine[],
    done: JobWorkLine[],
  ): JobWorkOrderLine[] => {
    const want = sum(ordered);
    const got = sum(done);
    return [...want].map(([itemId, qty]) => ({
      itemId,
      itemName: item(itemId)?.name ?? "Removed item",
      unit: item(itemId)?.unit ?? "",
      ordered: qty,
      done: got.get(itemId) ?? 0,
      pending: Math.max(0, quantity(qty - (got.get(itemId) ?? 0))),
    }));
  };
  return vouchers
    .filter((v) => v.status === "posted" && v.jobWork?.kind === "order")
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    )
    .map((v) => {
      const jw = v.jobWork!;
      const mine = linked.filter((x) => x.jobWork!.orderId === v.id);
      // Out: material goes on sends, comes back on receives; in: the reverse.
      const materialKind = jw.side === "out" ? "send" : "receive";
      const material = mine
        .filter((x) => x.jobWork!.kind === materialKind)
        .flatMap((x) => x.jobWork!.lines);
      const back = mine
        .filter((x) => x.jobWork!.kind !== materialKind)
        .flatMap((x) => [...x.jobWork!.lines, ...(x.jobWork!.output ?? [])]);
      const goods = compare(jw.output?.length ? jw.output : jw.lines, back);
      const done = goods.every((g) => g.pending === 0);
      return {
        voucherId: v.id,
        number: v.number,
        date: v.date,
        ...(jw.dueDate ? { dueDate: jw.dueDate } : {}),
        side: jw.side,
        partyId: jw.partyId,
        partyName:
          parties.find((p) => p.id === jw.partyId)?.name ?? "Removed party",
        material: compare(jw.lines, material),
        goods,
        status: done ? "done" : "open",
        overdue: !done && !!jw.dueDate && jw.dueDate < asOf,
        ...(jw.note ? { note: jw.note } : {}),
      };
    });
}
