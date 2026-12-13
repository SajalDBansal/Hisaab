import { describe, expect, test } from "bun:test";
import type { Item, Party } from "../src/types";
import { blankBooks } from "../src/mock/seed";
import {
  cancelBlocker,
  createJobWork,
  createSale,
} from "../src/mock/db";
import { jobWorkOrders, jobWorkStock } from "../src/accounting/jobWork";
import {
  featureSwitchOffBlocker,
  godownStock,
} from "../src/accounting/godowns";
import { stockQty } from "../src/accounting/stock";

const party = (id: string, type: Party["type"]): Party => ({
  id,
  name: id,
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
    party("customer", "customer"),
    { ...party("tailor", "supplier"), gstin: "09BBBBB1111B1ZL" },
    party("principal", "customer"),
  ];
  db.items = [
    goods("cloth", { openingStock: 20, openingCost: 10000 }),
    goods("shirt"),
  ];
  db.firmFeatures = { features: { jobWork: on }, version: 1 };
  return db;
}

describe("job work (doc 37, T41)", () => {
  test("material sent stays yours but leaves the godown; it comes back processed at cost", () => {
    const db = books();
    const order = createJobWork(db, {
      kind: "order",
      date: "2026-10-01",
      side: "out",
      partyId: "tailor",
      lines: [{ itemId: "cloth", qty: 10 }],
      output: [{ itemId: "shirt", qty: 8 }],
      dueDate: "2026-10-10",
    });
    expect(order.journalLines).toEqual([]);
    const sent = createJobWork(db, {
      kind: "send",
      date: "2026-10-02",
      side: "out",
      partyId: "tailor",
      orderId: order.id,
      lines: [{ itemId: "cloth", qty: 10 }],
    });
    expect(sent.stockTransfer?.toJobWorkerId).toBe("tailor");
    // Still yours (stock and value) but not in the godown, so it can't be sold.
    expect(stockQty(db.items[0], db.vouchers)).toBe(20);
    expect(
      godownStock(db.items, db.vouchers, db.godowns).find(
        (r) => r.itemId === "cloth",
      )?.qty,
    ).toBe(10);
    expect(() =>
      createSale(db, {
        partyId: "customer",
        date: "2026-10-03",
        lines: [{ itemId: "cloth", qty: 11, rate: 20000, gstRate: 18 }],
        charges: [],
      }),
    ).toThrow(/Only 10/);
    expect(jobWorkStock(db.items, db.vouchers, db.parties)).toEqual([
      expect.objectContaining({
        side: "out",
        partyId: "tailor",
        itemId: "cloth",
        qty: 10,
        stockCost: 100000,
      }),
    ]);
    expect(
      featureSwitchOffBlocker(db, { jobWork: true }, { jobWork: false }),
    ).toMatch(/job worker/);

    // 8 shirts made from 9 m, 1 m back unused.
    const back = createJobWork(db, {
      kind: "receive",
      date: "2026-10-05",
      side: "out",
      partyId: "tailor",
      orderId: order.id,
      lines: [{ itemId: "cloth", qty: 1 }],
      made: {
        itemId: "shirt",
        qty: 8,
        components: [{ itemId: "cloth", qty: 9 }],
      },
    });
    expect(back.production?.jobWorkerId).toBe("tailor");
    expect(back.production?.stockCost).toBe(90000);
    expect(stockQty(db.items[0], db.vouchers)).toBe(11);
    expect(stockQty(db.items[1], db.vouchers)).toBe(8);
    expect(jobWorkStock(db.items, db.vouchers, db.parties)).toEqual([]);
    const [row] = jobWorkOrders(
      db.vouchers,
      db.items,
      db.parties,
      "2026-10-20",
    );
    expect(row.status).toBe("done");
    expect(row.material).toEqual([
      expect.objectContaining({ itemId: "cloth", ordered: 10, done: 10 }),
    ]);
    expect(row.goods).toEqual([
      expect.objectContaining({ itemId: "shirt", ordered: 8, done: 8 }),
    ]);
    expect(cancelBlocker(db, order)).toMatch(/Cancel them first/);
  });

  test("can't send more than is in the godown or get back more than was sent", () => {
    const db = books();
    expect(() =>
      createJobWork(db, {
        kind: "send",
        date: "2026-10-02",
        side: "out",
        partyId: "tailor",
        lines: [{ itemId: "cloth", qty: 21 }],
      }),
    ).toThrow(/Only 20/);
    createJobWork(db, {
      kind: "send",
      date: "2026-10-02",
      side: "out",
      partyId: "tailor",
      lines: [{ itemId: "cloth", qty: 5 }],
    });
    expect(() =>
      createJobWork(db, {
        kind: "receive",
        date: "2026-10-03",
        side: "out",
        partyId: "tailor",
        lines: [{ itemId: "cloth", qty: 6 }],
      }),
    ).toThrow(/Only 5/);
  });

  test("job work in is quantities only; overdue open orders show", () => {
    const db = books();
    const order = createJobWork(db, {
      kind: "order",
      date: "2026-10-01",
      side: "in",
      partyId: "principal",
      lines: [{ itemId: "cloth", qty: 50 }],
      output: [{ itemId: "shirt", qty: 40 }],
      dueDate: "2026-10-05",
    });
    createJobWork(db, {
      kind: "receive",
      date: "2026-10-02",
      side: "in",
      partyId: "principal",
      orderId: order.id,
      lines: [{ itemId: "cloth", qty: 50 }],
    });
    createJobWork(db, {
      kind: "send",
      date: "2026-10-04",
      side: "in",
      partyId: "principal",
      orderId: order.id,
      lines: [{ itemId: "cloth", qty: 40 }],
      output: [{ itemId: "shirt", qty: 30 }],
    });
    expect(stockQty(db.items[0], db.vouchers)).toBe(20);
    expect(jobWorkStock(db.items, db.vouchers, db.parties)).toEqual([
      expect.objectContaining({ side: "in", itemId: "cloth", qty: 10 }),
    ]);
    const [row] = jobWorkOrders(
      db.vouchers,
      db.items,
      db.parties,
      "2026-10-20",
    );
    expect([row.status, row.overdue, row.goods[0].pending]).toEqual([
      "open",
      true,
      10,
    ]);
  });

  test("switched off, nothing can be entered", () => {
    expect(() =>
      createJobWork(books(false), {
        kind: "order",
        date: "2026-10-01",
        side: "out",
        partyId: "tailor",
        lines: [{ itemId: "cloth", qty: 1 }],
      }),
    ).toThrow(/switched off/);
  });
});

