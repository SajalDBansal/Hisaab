import {
  bomCostSheet,
  cleanBom,
  productionRows,
  type BomCostSheet,
  type BomInput,
  type ProductionInput,
  type ProductionRow,
} from "../accounting/manufacturing";
import { newId } from "../books/base";
import { createProduction } from "../books/moneyEntries";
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
