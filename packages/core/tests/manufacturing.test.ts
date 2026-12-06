import { describe, expect, test } from "bun:test";
import type { Item, Party } from "../src/types";
import { blankBooks } from "../src/mock/seed";
import {
  cancelBlocker,
  cancelVoucher,
  createProduction,
  createPurchase,
  createSale,
} from "../src/mock/db";
import {
  bomComponentsFor,
  bomCostSheet,
  cleanBom,
  productionRows,
} from "../src/accounting/manufacturing";
import { productionLotId, stockLots } from "../src/accounting/stockLots";
import { stockQty, stockMovements } from "../src/accounting/stock";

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

const goods = (id: string, extra: Partial<Item> = {}): Item => ({
  id,
  name: id,
  code: "",
  hsn: "1001",
  group: "",
  taxType: "taxable",
  gstRate: 18,
  unit: "Nos",
  purchasePrice: 1000,
  salePrice: 5000,
  mrp: 0,
  reorderLevel: 0,
  openingStock: 0,
  ...extra,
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
  // Opening: 10 legs at ₹10, 4 tops at ₹50; then 10 legs bought at ₹12.
  db.items = [
    goods("table"),
    goods("leg", { openingStock: 10, openingCost: 1000 }),
    goods("top", { openingStock: 4, openingCost: 5000 }),
    goods("phone", { trackSerials: true }),
  ];
  db.firmFeatures = { features: { manufacturing: on }, version: 1 };
  createPurchase(db, {
    partyId: "supplier",
    date: "2026-10-01",
    lines: [{ itemId: "leg", qty: 10, rate: 1200, gstRate: 18 }],
    charges: [],
    supplierInvoiceNo: "S-1",
  });
  db.boms = [
    {
      id: "bom",
      itemId: "table",
      outputQty: 1,
      components: [
        { itemId: "leg", qty: 4, wastagePct: 0 },
        { itemId: "top", qty: 1 },
      ],
      active: true,
    },
  ];
  return db;
}

describe("manufacturing (doc 37, T40)", () => {
  test("BOM rules: one per item, no self, no serial items, wastage 0-100", () => {
    const db = books();
    const base = {
      itemId: "top",
      outputQty: 1,
      components: [{ itemId: "leg", qty: 1 }],
      active: true,
    };
    expect(cleanBom(db.items, base, db.boms!)).toMatchObject(base);
    expect(() =>
      cleanBom(db.items, { ...base, itemId: "table" }, db.boms!),
    ).toThrow(/already has/);
    expect(() =>
      cleanBom(
        db.items,
        { ...base, components: [{ itemId: "top", qty: 1 }] },
        db.boms!,
      ),
    ).toThrow(/itself/);
    expect(() =>
      cleanBom(
        db.items,
        { ...base, components: [{ itemId: "phone", qty: 1 }] },
        db.boms!,
      ),
    ).toThrow(/serial/);
    expect(() =>
      cleanBom(
        db.items,
        { ...base, components: [{ itemId: "leg", qty: 1, wastagePct: 120 }] },
        db.boms!,
      ),
    ).toThrow(/Wastage/);
    expect(
      bomComponentsFor(
        {
          outputQty: 2,
          components: [{ itemId: "leg", qty: 4, wastagePct: 5 }],
        },
        3,
      ),
    ).toEqual([{ itemId: "leg", qty: 6.3 }]);
  });

  test("production consumes FIFO and makes a lot at rolled-up cost; no postings", () => {
    const db = books();
    const v = createProduction(db, {
      date: "2026-10-05",
      itemId: "table",
      qty: 3,
    });
    // 12 legs: 10 opening at ₹10 then 2 bought at ₹12; 3 tops at ₹50.
    expect(v.production?.stockCost).toBe(10 * 1000 + 2 * 1200 + 3 * 5000);
    expect(v.production?.bomId).toBe("bom");
    expect(v.journalLines).toEqual([]);
    expect(v.amount).toBe(0);
    const table = db.items[0];
    const [, lot] = stockLots(table, db.vouchers);
    expect(lot).toMatchObject({ id: productionLotId(v), qty: 3, value: 27400 });
    expect(stockQty(db.items[1], db.vouchers)).toBe(8);
    expect(stockQty(table, db.vouchers)).toBe(3);
    expect(stockMovements("leg", [v])).toEqual([
      expect.objectContaining({ qty: -12 }),
    ]);
    expect(productionRows(db.vouchers, db.items, db.godowns)).toEqual([
      expect.objectContaining({ qty: 3, stockCost: 27400, unitCost: 9133 }),
    ]);
    // Value only moves between items: what left the components arrived in the table.
    const value = (id: string) =>
      stockLots(
        db.items.find((i) => i.id === id)!,
        db.vouchers,
      ).reduce((s, l) => s + l.value, 0);
    expect(value("leg") + value("top") + value("table")).toBe(
      10 * 1000 + 10 * 1200 + 4 * 5000,
    );
  });

  test("short stock, serial items and a switched-off module are refused", () => {
    const db = books();
    expect(() =>
      createProduction(db, { date: "2026-10-05", itemId: "table", qty: 5 }),
    ).toThrow(/Only 4 Nos of top/);
    expect(() =>
      createProduction(db, {
        date: "2026-10-05",
        itemId: "phone",
        qty: 1,
        components: [{ itemId: "leg", qty: 1 }],
      }),
    ).toThrow(/serial/);
    expect(() =>
      createProduction(books(false), {
        date: "2026-10-05",
        itemId: "table",
        qty: 1,
      }),
    ).toThrow(/switched off/);
  });

  test("cancelling is refused once the goods made are sold, and returns components", () => {
    const db = books();
    const v = createProduction(db, {
      date: "2026-10-05",
      itemId: "table",
      qty: 2,
      components: [
        { itemId: "leg", qty: 8 },
        { itemId: "top", qty: 2 },
      ],
    });
    expect(v.production?.bomId).toBeUndefined();
    const sale = createSale(db, {
      partyId: "customer",
      date: "2026-10-06",
      lines: [{ itemId: "table", qty: 1, rate: 50000, gstRate: 18 }],
      charges: [],
    });
    expect(sale.lines?.[0].stockCost).toBe(9000);
    expect(cancelBlocker(db, v)).toMatch(/already used/);
    cancelVoucher(db, sale.id, "Wrong", "2026-10-07T00:00:00Z");
    expect(cancelBlocker(db, v)).toBeNull();
    cancelVoucher(db, v.id, "Wrong", "2026-10-07T00:00:00Z");
    expect(stockQty(db.items[1], db.vouchers)).toBe(20);
  });

  test("a backdated production can't take stock a later sale already used", () => {
    const db = books();
    createSale(db, {
      partyId: "customer",
      date: "2026-10-10",
      lines: [{ itemId: "top", qty: 4, rate: 9000, gstRate: 18 }],
      charges: [],
    });
    expect(() =>
      createProduction(db, { date: "2026-10-05", itemId: "table", qty: 1 }),
    ).toThrow(/already used/);
  });

  test("the cost sheet values components at FIFO cost of stock in hand", () => {
    const db = books();
    const sheet = bomCostSheet(db.items, db.vouchers, db.boms![0]);
    expect(sheet.lines).toEqual([
      expect.objectContaining({ itemId: "leg", qty: 4, stockCost: 4000 }),
      expect.objectContaining({ itemId: "top", qty: 1, stockCost: 5000 }),
    ]);
    expect(sheet.unitCost).toBe(9000);
  });
});
