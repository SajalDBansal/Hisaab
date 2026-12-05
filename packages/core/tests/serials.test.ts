import { describe, expect, test } from "bun:test";
import type { Party } from "../src/types";
import { blankBooks } from "../src/mock/seed";
import {
  createItem,
  createNote,
  createPurchase,
  createSale,
  createStockTransfer,
  updateItem,
} from "../src/mock/db";
import {
  serialReport,
  serialsInStock,
  featureSwitchOffBlocker,
} from "../src/index";
import { stockLots } from "../src/accounting/stockLots";
import { prepareStockAdjustment } from "../src/accounting/inventoryAdjustments";

const party = (type: Party["type"]): Party => ({
  id: type,
  name: type,
  type,
  phone: "",
  city: "Mathura",
  stateCode: "09",
  creditDays: 15,
  creditLimit: 0,
  openingBalance: 0,
  openingDate: "2026-04-01",
});

function books(on = true) {
  const db = blankBooks(
    {
      id: "f",
      name: "F",
      city: "Mathura",
      stateCode: "09",
      gstRegistration: "regular",
      gstin: "09AAAAA0000A1Z0",
    },
    "2026-10-26",
  );
  db.parties = [
    party("customer"),
    { ...party("supplier"), gstin: "09BBBBB1111B1ZL" },
  ];
  db.godowns = [{ id: "east", name: "East", active: true }];
  db.firmFeatures = { features: { serials: on, godowns: true }, version: 1 };
  const base = {
    code: "",
    hsn: "8517",
    group: "",
    taxType: "taxable" as const,
    gstRate: 18 as const,
    unit: "Nos",
    purchasePrice: 1000000,
    salePrice: 1500000,
    mrp: 0,
    reorderLevel: 0,
    openingStock: 0,
  };
  db.items = [
    { id: "phone", name: "Phone", ...base, trackSerials: true },
    { id: "case", name: "Case", ...base },
  ];
  return db;
}

const buy = (
  db: ReturnType<typeof books>,
  serials: string[],
  qty = serials.length,
) =>
  createPurchase(db, {
    partyId: "supplier",
    date: "2026-10-01",
    lines: [{ itemId: "phone", qty, rate: 1000000, gstRate: 18, serials }],
    charges: [],
    supplierInvoiceNo: `S-${db.vouchers.length}`,
  });
const sell = (
  db: ReturnType<typeof books>,
  serials: string[],
  godownId?: string,
) =>
  createSale(db, {
    partyId: "customer",
    date: "2026-10-10",
    lines: [
      {
        itemId: "phone",
        qty: serials.length || 1,
        rate: 1500000,
        gstRate: 18,
        serials,
        godownId,
      },
    ],
    charges: [],
  });

describe("serial numbers (doc 37, T33)", () => {
  test("purchases list one serial per unit, unique per item", () => {
    const db = books();
    expect(() => buy(db, ["A1"], 2)).toThrow(/List 2 serial numbers/);
    expect(() => buy(db, ["A1", "A1"])).toThrow(/listed twice/);
    buy(db, ["A1", "A2", " A3 "]);
    expect(
      serialsInStock(stockLots(db.items[0], db.vouchers), "phone"),
    ).toEqual(["A1", "A2", "A3"]);
    expect(() => buy(db, ["A3"])).toThrow(
      /A3 of Phone is already in your books/,
    );
    expect(() =>
      createPurchase(db, {
        partyId: "supplier",
        date: "2026-10-01",
        lines: [
          { itemId: "case", qty: 1, rate: 100, gstRate: 18, serials: ["X"] },
        ],
        charges: [],
        supplierInvoiceNo: "S-case",
      }),
    ).toThrow(/doesn't track serial numbers/);
  });

  test("a sale picks in-stock serials from their lots; returns bring them back", () => {
    const db = books();
    buy(db, ["A1", "A2"]);
    buy(db, ["B1"]);
    expect(() => sell(db, [])).toThrow(/List 1 serial number/);
    expect(() => sell(db, ["Z9"])).toThrow(/Z9 is not in stock/);
    const sale = sell(db, ["B1", "A2"]);
    // One row per lot, each with its own serials.
    expect(sale.lines?.map((l) => l.serials)).toEqual([["B1"], ["A2"]]);
    expect(() => sell(db, ["B1"])).toThrow(/B1 is not in stock/);
    expect(() =>
      createNote(db, "credit-note", {
        againstId: sale.id,
        date: "2026-10-12",
        lines: [{ index: 0, qty: 1, serials: ["A1"] }],
        reason: "Faulty",
      }),
    ).toThrow(/A1/);
    createNote(db, "credit-note", {
      againstId: sale.id,
      date: "2026-10-12",
      lines: [{ index: 0, qty: 1, serials: ["B1"] }],
      reason: "Faulty",
    });
    const rows = serialReport(db.items, db.vouchers, db.godowns);
    const status = (s: string) => rows.find((r) => r.serial === s)?.status;
    expect([status("A1"), status("A2"), status("B1")]).toEqual([
      "in-stock",
      "sold",
      "in-stock",
    ]);
    expect(
      rows.find((r) => r.serial === "B1")?.history.map((h) => h.type),
    ).toEqual(["purchase", "sale", "credit-note"]);
    expect(
      serialReport(db.items, db.vouchers, db.godowns, "b1").map(
        (r) => r.serial,
      ),
    ).toEqual(["B1"]);
  });

  test("debit notes send named serials back to the supplier", () => {
    const db = books();
    const bill = buy(db, ["A1", "A2"]);
    expect(() =>
      createNote(db, "debit-note", {
        againstId: bill.id,
        date: "2026-10-05",
        lines: [{ index: 0, qty: 1 }],
        reason: "Short",
      }),
    ).toThrow(/List 1 serial number/);
    createNote(db, "debit-note", {
      againstId: bill.id,
      date: "2026-10-05",
      lines: [{ index: 0, qty: 1, serials: ["A2"] }],
      reason: "Short",
    });
    const rows = serialReport(db.items, db.vouchers, db.godowns);
    expect(rows.find((r) => r.serial === "A2")?.status).toBe(
      "returned-to-supplier",
    );
  });

  test("transfers move named serials between godowns; sales pick from the godown", () => {
    const db = books();
    buy(db, ["A1", "A2"]);
    expect(() =>
      createStockTransfer(db, {
        date: "2026-10-03",
        toGodownId: "east",
        lines: [{ itemId: "phone", qty: 1 }],
      }),
    ).toThrow(/List 1 serial number/);
    createStockTransfer(db, {
      date: "2026-10-03",
      toGodownId: "east",
      lines: [{ itemId: "phone", qty: 1, serials: ["A2"] }],
    });
    expect(() => sell(db, ["A2"])).toThrow(/not in stock/);
    sell(db, ["A2"], "east");
    expect(
      serialReport(db.items, db.vouchers, db.godowns).find(
        (r) => r.serial === "A1",
      )?.godownName,
    ).toBe("Main godown");
  });

  test("a loss names the serials removed", () => {
    const db = books();
    const bill = buy(db, ["A1", "A2"]);
    const lotId = bill.lines![0].stockLotId!;
    const base = {
      kind: "damage" as const,
      itemId: "phone",
      lotId,
      date: "2026-10-20",
      expectedQty: 2,
      expectedValue: 2000000,
      quantity: 1,
      reason: "Broken",
    };
    expect(() => prepareStockAdjustment(db, base)).toThrow(
      /List 1 serial number/,
    );
    expect(() =>
      prepareStockAdjustment(db, { ...base, serials: ["Q"] }),
    ).toThrow(/Q of Phone is not in stock/);
    expect(
      prepareStockAdjustment(db, { ...base, serials: ["A1"] }).movement.serials,
    ).toEqual(["A1"]);
  });

  test("the module switched off refuses serials and items that track them", () => {
    const db = books(false);
    expect(() => buy(db, ["A1"])).toThrow(/switched off/);
    expect(
      featureSwitchOffBlocker(db, { serials: true }, { serials: false }),
    ).toMatch(/Track serial numbers" on Phone/);
  });
});

describe("serial tracking on items", () => {
  test("needs no stock in hand to start", () => {
    const db = books();
    expect(() =>
      createItem(db, {
        ...db.items[1],
        name: "Charger",
        openingStock: 3,
        trackSerials: true,
      }),
    ).toThrow(/no opening stock/);
    createPurchase(db, {
      partyId: "supplier",
      date: "2026-10-01",
      lines: [{ itemId: "case", qty: 2, rate: 100, gstRate: 18 }],
      charges: [],
      supplierInvoiceNo: "S-c",
    });
    expect(() =>
      updateItem(db, "case", { ...db.items[1], trackSerials: true }),
    ).toThrow(/stock in hand without serial numbers/);
  });
});
