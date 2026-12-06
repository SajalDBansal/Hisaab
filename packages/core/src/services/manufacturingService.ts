import {
  bomCostSheet,
  cleanBom,
  productionRows,
  type BomCostSheet,
  type BomInput,
  type ProductionInput,
  type ProductionRow,
} from "../accounting/manufacturing";
import {
  jobWorkOrders,
  jobWorkStock,
  type JobWorkMoveInput,
  type JobWorkOrderInput,
  type JobWorkOrderRow,
  type JobWorkStockRow,
} from "../accounting/jobWork";
import { newId } from "../books/base";
import { today } from "../dates";
import { createJobWork, createProduction } from "../books/moneyEntries";
import { FeatureOffError, featureOn } from "../features";
import { costPayloadForRead } from "../permissions";
import type { Bom, Voucher } from "../types";
import { clone, delay, getDb } from "./client";

const roleOf = () => {
  const db = getDb();
  return db.team.find((m) => m.id === db.currentUserId)?.role ?? "owner";
};

function requireManufacturing() {
  if (!featureOn(getDb().firmFeatures?.features, "manufacturing"))
    throw new FeatureOffError("manufacturing");
}

/** In-app demo of manufacturing (doc 37, T40); the API applies the same rules. */
export const manufacturingService = {
  /** Real API: GET /inventory/boms */
  async boms(): Promise<Bom[]> {
    await delay();
    requireManufacturing();
    return clone(getDb().boms ?? []);
  },

  /** Real API: POST /inventory/boms, or PUT …/:id with If-Match. */
  async saveBom(input: BomInput, id?: string, _version?: number): Promise<Bom> {
    void _version;
    await delay();
    requireManufacturing();
    const db = getDb();
    const rows = (db.boms ??= []);
    const clean = cleanBom(db.items, input, rows, id);
    if (id) {
      const index = rows.findIndex((b) => b.id === id);
      if (index < 0) throw new Error("Bill of materials not found.");
      rows[index] = { id, ...clean, version: (rows[index].version ?? 1) + 1 };
      return clone(rows[index]);
    }
    const row: Bom = { id: newId("bom"), ...clean, version: 1 };
    rows.push(row);
    return clone(row);
  },

  /** What a BOM costs today. Real API: GET /inventory/boms/:id/cost */
  async costSheet(id: string): Promise<BomCostSheet> {
    await delay();
    requireManufacturing();
    const db = getDb();
    const bom = db.boms?.find((b) => b.id === id);
    if (!bom) throw new Error("Bill of materials not found.");
    return clone(
      costPayloadForRead(roleOf(), bomCostSheet(db.items, db.vouchers, bom)),
    );
  },

  /** The production register. Real API: GET /inventory/productions */
  async productions(): Promise<ProductionRow[]> {
    await delay();
    requireManufacturing();
    const db = getDb();
    return clone(
      costPayloadForRead(
        roleOf(),
        productionRows(db.vouchers, db.items, db.godowns, db.parties),
      ),
    );
  },

  /** Real API: POST /inventory/productions */
  async produce(input: ProductionInput): Promise<Voucher> {
    await delay();
    return clone(createProduction(getDb(), input));
  },
};

/** In-app demo of job work (doc 37, T41); the API applies the same rules. */
export const jobWorkService = {
  /** Orders with what was done against them. Real API: GET /inventory/job-work/orders */
  async orders(): Promise<JobWorkOrderRow[]> {
    await delay();
    requireJobWork();
    const db = getDb();
    return clone(jobWorkOrders(db.vouchers, db.items, db.parties, today()));
  },

  /** Stock with job workers and material held for principals. Real API: GET /inventory/job-work/stock */
  async stock(): Promise<JobWorkStockRow[]> {
    await delay();
    requireJobWork();
    const db = getDb();
    return clone(
      costPayloadForRead(
        roleOf(),
        jobWorkStock(db.items, db.vouchers, db.parties),
      ),
    );
  },

  /** Real API: POST /inventory/job-work/orders */
  async order(input: JobWorkOrderInput): Promise<Voucher> {
    await delay();
    return clone(createJobWork(getDb(), { ...input, kind: "order" }));
  },

  /** Real API: POST /inventory/job-work/moves */
  async move(input: JobWorkMoveInput): Promise<Voucher> {
    await delay();
    return clone(createJobWork(getDb(), input));
  },
};

function requireJobWork() {
  if (!featureOn(getDb().firmFeatures?.features, "jobWork"))
    throw new FeatureOffError("jobWork");
}
