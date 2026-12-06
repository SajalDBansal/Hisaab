import {
  cleanGodown,
  godownStock,
  stockTransferRows,
  type GodownInput,
  type GodownStockRow,
  type StockTransferInput,
  type StockTransferRow,
} from "../accounting/godowns";
import { newId } from "../books/base";
import { createStockTransfer } from "../books/moneyEntries";
import { FeatureOffError, featureOn } from "../features";
import { costPayloadForRead } from "../permissions";
import type { Godown, Voucher } from "../types";
import { serialReport, type SerialRow } from "../accounting/serials";
import { clone, delay, getDb } from "./client";

const roleOf = () => {
  const db = getDb();
  return db.team.find((m) => m.id === db.currentUserId)?.role ?? "owner";
};

function requireGodowns() {
  if (!featureOn(getDb().firmFeatures?.features, "godowns"))
    throw new FeatureOffError("godowns");
}

/** In-app demo of godowns (doc 37, T32); the API applies the same rules. */
export const godownService = {
  /** Real API: GET /inventory/godowns (the main godown is built in, not listed). */
  async list(): Promise<Godown[]> {
    await delay();
    return clone(getDb().godowns ?? []);
  },

  /** Real API: POST /inventory/godowns, or PUT …/:id with If-Match. */
  async save(input: GodownInput, id?: string, _version?: number) {
    void _version;
    await delay();
    requireGodowns();
    const db = getDb();
    const rows = (db.godowns ??= []);
    const clean = cleanGodown(input, rows, id);
    if (id) {
      const index = rows.findIndex((g) => g.id === id);
      if (index < 0) throw new Error("Godown not found.");
      rows[index] = { id, ...clean, version: (rows[index].version ?? 1) + 1 };
      return clone(rows[index]);
    }
    const row: Godown = { id: newId("gd"), ...clean, version: 1 };
    rows.push(row);
    return clone(row);
  },

  /** Stock in each godown. Real API: GET /inventory/godown-stock?date= */
  async stock(date?: string): Promise<GodownStockRow[]> {
    await delay();
    const db = getDb();
    return clone(
      costPayloadForRead(
        roleOf(),
        godownStock(db.items, db.vouchers, db.godowns, date),
      ),
    );
  },

  /** Real API: GET /inventory/transfers */
  async transfers(): Promise<StockTransferRow[]> {
    await delay();
    const db = getDb();
    return clone(stockTransferRows(db.vouchers, db.items, db.godowns));
  },

  /** Real API: POST /inventory/transfers */
  async transfer(input: StockTransferInput): Promise<Voucher> {
    await delay();
    return clone(createStockTransfer(getDb(), input));
  },
};

/** Serial-wise report in the demo (doc 37, T33). Real API: GET /inventory/serials?search= */
export const serialService = {
  async report(search?: string): Promise<SerialRow[]> {
    await delay();
    const db = getDb();
    return clone(serialReport(db.items, db.vouchers, db.godowns, search));
  },
};
