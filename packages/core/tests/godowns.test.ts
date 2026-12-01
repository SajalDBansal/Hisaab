import { describe, expect, test } from "bun:test";
import type { Party } from "../src/types";
import { blankBooks } from "../src/mock/seed";
import {
  createNote,
  createOrder,
  createPurchase,
  createSale,
  createStockTransfer,
  cancelBlocker,
  updateInvoice,
} from "../src/mock/db";
import {
  featureSwitchOffBlocker,
  godownStock,
  prepareStockTransfer,
} from "../src/accounting/godowns";
import { MAIN_GODOWN, stockLots } from "../src/accounting/stockLots";
import { prepareStockAdjustment } from "../src/accounting/inventoryAdjustments";
import { stockQty } from "../src/accounting/stock";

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
  db.items = [
    {
      id: "item",
      name: "Item",
      code: "",
      hsn: "1001",
      group: "",
      taxType: "taxable",
      gstRate: 18,
      unit: "Nos",
      purchasePrice: 10000,
      salePrice: 20000,
      mrp: 0,
      reorderLevel: 0,
      openingStock: 4,
      openingCost: 9000,
    },
  ];
  db.godowns = [
    { id: "east", name: "East", active: true },
    { id: "old", name: "Old", active: false },
  ];
  db.firmFeatures = { features: { godowns: on }, version: 1 };
  return db;
}

const buy = (db: ReturnType<typeof books>, qty: number, godownId?: string) =>
  createPurchase(db, {
    partyId: "supplier",
    date: "2026-10-01",
    lines: [{ itemId: "item", qty, rate: 10000, gstRate: 18, godownId }],
    charges: [],
    supplierInvoiceNo: `S-${db.vouchers.length}`,
  });
const sell = (db: ReturnType<typeof books>, qty: number, godownId?: string) =>
  createSale(db, {
    partyId: "customer",
    date: "2026-10-10",
    lines: [{ itemId: "item", qty, rate: 20000, gstRate: 18, godownId }],
    charges: [],
  });
const inGodown = (db: ReturnType<typeof books>, key: string, date?: string) =>
  godownStock(db.items, db.vouchers, db.godowns, date).find(
    (r) => r.godownId === key && r.itemId === "item",
  );

describe("godowns (doc 37, T32)", () => {
  test("with the module off every lot is in the main godown and bills look as before", () => {
    const db = books(false);
    const bill = buy(db, 10);
    expect(bill.lines?.[0].godownId).toBeUndefined();
    const lots = stockLots(db.items[0], db.vouchers);
    expect(lots.every((l) => !l.godowns)).toBe(true);
    expect(() => buy(db, 1, "east")).toThrow(/switched off/);
    expect(() =>
      prepareStockTransfer(db, {
        date: "2026-10-02",
        toGodownId: "east",
        lines: [{ itemId: "item", qty: 1 }],
      }),
    ).toThrow(/switched off/);
    expect(godownStock(db.items, db.vouchers, db.godowns)).toEqual([
      expect.objectContaining({ godownId: MAIN_GODOWN, qty: 14 }),
    ]);
  });

  test("purchases go into a godown; sales take oldest stock from the godown on the line", () => {
    const db = books();
    buy(db, 10, "east");
    expect(inGodown(db, "east")?.qty).toBe(10);
    expect(inGodown(db, MAIN_GODOWN)?.qty).toBe(4);
    // Main holds only the opening 4.
    expect(() => sell(db, 5)).toThrow(/Only 4 units/);
    const [sale] = [sell(db, 6, "east")];
    expect(sale.lines?.[0].godownId).toBe("east");
    expect(sale.lines?.[0].stockCost).toBe(60000);
    expect(inGodown(db, "east")?.qty).toBe(4);
    expect(stockQty(db.items[0], db.vouchers)).toBe(8);
    expect(() => buy(db, 1, "old")).toThrow(/Old is switched off/);
    expect(() => buy(db, 1, "nowhere")).toThrow(/Pick a godown/);
  });

  test("a transfer moves lots at cost, oldest first, and keeps FIFO in the new godown", () => {
    const db = books();
    buy(db, 10);
    const transfer = createStockTransfer(db, {
      date: "2026-10-05",
      toGodownId: "east",
      lines: [{ itemId: "item", qty: 6 }],
      reason: "Shop restock",
    });
    expect(transfer.type).toBe("journal");
    expect(transfer.amount).toBe(0);
    expect(transfer.stockTransfer?.lines).toEqual([
      { itemId: "item", lotId: "opening:item", qty: 4 },
      expect.objectContaining({ itemId: "item", qty: 2 }),
    ]);
    // Value moves with the lots: 4 × 90 + 2 × 100.
    expect(inGodown(db, "east")?.value).toBe(56000);
    expect(inGodown(db, MAIN_GODOWN)?.value).toBe(80000);
    expect(inGodown(db, "east", "2026-10-04")).toBeUndefined();
    const sale = sell(db, 5, "east");
    expect(sale.lines?.map((l) => l.stockCost)).toEqual([36000, 10000]);
    expect(() =>
      createStockTransfer(db, {
        date: "2026-10-11",
        fromGodownId: "east",
        lines: [{ itemId: "item", qty: 2 }],
      }),
    ).toThrow(/Only 1 Nos of Item are in East/);
    expect(() =>
      createStockTransfer(db, {
        date: "2026-10-11",
        fromGodownId: "east",
        toGodownId: "east",
        lines: [{ itemId: "item", qty: 1 }],
      }),
    ).toThrow(/two different godowns/);
  });

  test("a transfer can be cancelled only while its stock is unused", () => {
    const db = books();
    buy(db, 10);
    const transfer = createStockTransfer(db, {
      date: "2026-10-05",
      toGodownId: "east",
      lines: [{ itemId: "item", qty: 5 }],
    });
    expect(cancelBlocker(db, transfer)).toBeNull();
    sell(db, 2, "east");
    expect(cancelBlocker(db, transfer)).toMatch(/already used/);
  });

  test("a backdated transfer can't take stock a later sale already used", () => {
    const db = books();
    buy(db, 10, "east");
    sell(db, 8, "east");
    expect(() =>
      createStockTransfer(db, {
        date: "2026-10-02",
        fromGodownId: "east",
        lines: [{ itemId: "item", qty: 5 }],
      }),
    ).toThrow(/already used/);
  });

  test("returns come back into a godown; debit notes leave from the one named", () => {
    const db = books();
    const bill = buy(db, 10, "east");
    const sale = sell(db, 3, "east");
    createNote(db, "credit-note", {
      againstId: sale.id,
      date: "2026-10-12",
      lines: [{ index: 0, qty: 1 }],
      reason: "Damaged",
    });
    expect(inGodown(db, "east")?.qty).toBe(8);
    createNote(db, "credit-note", {
      againstId: sale.id,
      date: "2026-10-12",
      lines: [{ index: 0, qty: 1, godownId: MAIN_GODOWN }],
      reason: "Damaged",
    });
    expect(inGodown(db, MAIN_GODOWN)?.qty).toBe(5);
    expect(() =>
      createNote(db, "debit-note", {
        againstId: bill.id,
        date: "2026-10-13",
        lines: [{ index: 0, qty: 9 }],
        reason: "Short",
      }),
    ).toThrow(/Only 8 units remain/);
    createNote(db, "debit-note", {
      againstId: bill.id,
      date: "2026-10-13",
      lines: [{ index: 0, qty: 2 }],
      reason: "Short",
    });
    expect(inGodown(db, "east")?.qty).toBe(6);
  });

  test("challans move stock out of their godown", () => {
    const db = books();
    buy(db, 10, "east");
    createOrder(db, "delivery-note", {
      partyId: "customer",
      date: "2026-10-09",
      lines: [
        { itemId: "item", qty: 4, rate: 20000, gstRate: 18, godownId: "east" },
      ],
      charges: [],
    });
    expect(inGodown(db, "east")?.qty).toBe(6);
  });

  test("counts and damage are of one godown's stock", () => {
    const db = books();
    const bill = buy(db, 10, "east");
    const lotId = bill.lines![0].stockLotId!;
    const prepared = prepareStockAdjustment(db, {
      kind: "damage",
      itemId: "item",
      lotId,
      godownId: "east",
      date: "2026-10-20",
      expectedQty: 10,
      expectedValue: 100000,
      quantity: 2,
      reason: "Broken",
    });
    expect(prepared.movement).toMatchObject({
      quantity: -2,
      value: -20000,
      godownId: "east",
    });
    expect(() =>
      prepareStockAdjustment(db, {
        kind: "damage",
        itemId: "item",
        lotId,
        date: "2026-10-20",
        expectedQty: 0,
        expectedValue: 100000,
        quantity: 2,
        reason: "Broken",
      }),
    ).toThrow(/exceeds/);
  });

  test("an edit with the module off keeps the row's saved godown", () => {
    const db = books();
    buy(db, 10, "east");
    const sale = sell(db, 2, "east");
    db.firmFeatures = { features: { godowns: false }, version: 2 };
    const edited = updateInvoice(
      db,
      sale.id,
      {
        partyId: "customer",
        date: "2026-10-10",
        lines: [{ itemId: "item", qty: 3, rate: 20000, gstRate: 18 }],
        charges: [],
      },
      new Date().toISOString(),
    );
    expect(edited.lines?.[0].godownId).toBe("east");
    expect(inGodown(db, "east")?.qty).toBe(7);
  });

  test("per-godown minimum levels and the switch-off guard", () => {
    const db = books();
    db.items[0].godownLevels = { east: 5, [MAIN_GODOWN]: 2 };
    expect(inGodown(db, "east")).toMatchObject({
      qty: 0,
      minimum: 5,
      low: true,
    });
    expect(inGodown(db, MAIN_GODOWN)).toMatchObject({ qty: 4, low: false });
    buy(db, 3, "east");
    expect(
      featureSwitchOffBlocker(db, { godowns: true }, { godowns: false }),
    ).toMatch(/East still holds 3 Nos of Item/);
    createStockTransfer(db, {
      date: "2026-10-20",
      fromGodownId: "east",
      lines: [{ itemId: "item", qty: 3 }],
    });
    expect(
      featureSwitchOffBlocker(db, { godowns: true }, { godowns: false }),
    ).toBeNull();
  });
});
