import { describe, expect, test } from "bun:test";
import type { InvoiceLine, Party } from "../src/types";
import { blankBooks } from "../src/mock/seed";
import {
  createJournal,
  createNote,
  createPayment,
  createPurchase,
  createReceipt,
  createSale,
  createExpense,
} from "../src/mock/db";
import {
  buildReport,
  cashFlow,
  COST_REPORTS,
  REPORT_IDS,
  type ReportRequest,
} from "../src/reporting";
import { accountBalances } from "../src/accounting/generalLedger";

const party = (id: string, type: Party["type"]): Party => ({
  id,
  name: id,
  type,
  phone: "",
  city: "Mathura",
  stateCode: "09",
  creditDays: 30,
  creditLimit: 0,
  openingBalance: 0,
  openingDate: "2026-04-01",
  ...(type === "supplier" ? { gstin: "09BBBBB1111B1ZL" } : {}),
});

const item = (id: string, group: string, extra = {}) => ({
  id,
  name: id,
  code: "",
  hsn: "1006",
  group,
  taxType: "taxable" as const,
  gstRate: 5 as const,
  unit: "Kg",
  purchasePrice: 4000,
  salePrice: 5000,
  mrp: 0,
  reorderLevel: 0,
  openingStock: 0,
  ...extra,
});

function books() {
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
  db.ledgers[0].openingBalance = 500000;
  db.ledgers.push({
    id: "bank",
    name: "SBI",
    kind: "bank",
    shortName: "SBI",
    openingBalance: 1000000,
  });
  db.parties = [party("Asha", "customer"), party("Supplier A", "supplier")];
  db.items = [
    item("Rice", "Grains", { openingStock: 10, openingCost: 3500 }),
    item("Dal", "Pulses"),
    item("Oil", "Oils"),
  ];
  return db;
}
const line = (itemId: string, qty: number, rate: number): InvoiceLine => ({
  itemId,
  qty,
  rate,
  gstRate: 5,
});
const request = (
  report: ReportRequest["report"],
  extra: Partial<ReportRequest> = {},
): ReportRequest => ({
  report,
  from: "2026-05-01",
  to: "2026-10-26",
  includeNarration: false,
  includeZeroBalances: false,
  ...extra,
});
const cells = (doc: ReturnType<typeof buildReport>, section = 0) =>
  doc.sections[section].rows.filter((r) => !r.total).map((r) => r.cells);

/** A trading period with credit sales, part payments, a fixed asset, a loan, drawings and depreciation. */
function trade() {
  const db = books();
  // Before the period: a purchase so opening balances are not all zero.
  createPurchase(db, {
    date: "2026-04-10",
    partyId: "Supplier A",
    lines: [line("Rice", 100, 4000), line("Dal", 20, 8000)],
  });
  const sale = createSale(db, {
    date: "2026-05-05",
    partyId: "Asha",
    lines: [line("Rice", 60, 6000), line("Dal", 5, 10000)],
  });
  createReceipt(db, {
    date: "2026-05-20",
    partyId: "Asha",
    amount: Math.round(sale.amount / 2),
    mode: "bank",
    ledgerId: "bank",
    allocations: [{ voucherId: sale.id, amount: Math.round(sale.amount / 2) }],
  });
  const bill = createPurchase(db, {
    date: "2026-06-01",
    partyId: "Supplier A",
    lines: [line("Oil", 30, 12000)],
  });
  createPayment(db, {
    date: "2026-06-15",
    partyId: "Supplier A",
    amount: 200000,
    mode: "bank",
    ledgerId: "bank",
    allocations: [{ voucherId: bill.id, amount: 200000 }],
  });
  createExpense(db, {
    date: "2026-06-20",
    expenseHead: "Rent",
    amount: 150000,
    mode: "cash",
    ledgerId: "cash",
  });
  // Furniture bought for cash, a bank loan taken, the owner's drawings.
  createJournal(db, {
    date: "2026-07-01",
    lines: [
      {
        account: "asset:Furniture",
        name: "Furniture",
        debit: 300000,
        credit: 0,
      },
      { account: "ledger:bank", name: "SBI", debit: 0, credit: 300000 },
    ],
  });
  createJournal(db, {
    date: "2026-07-02",
    lines: [
      { account: "ledger:bank", name: "SBI", debit: 500000, credit: 0 },
      { account: "capital", name: "Capital", debit: 0, credit: 500000 },
    ],
  });
  createJournal(db, {
    date: "2026-07-03",
    lines: [
      { account: "drawings", name: "Drawings", debit: 40000, credit: 0 },
      { account: "ledger:cash", name: "Cash", debit: 0, credit: 40000 },
    ],
  });
  // Depreciation: no cash moves.
  createJournal(db, {
    date: "2026-09-30",
    lines: [
      {
        account: "expense:Depreciation",
        name: "Depreciation",
        debit: 30000,
        credit: 0,
      },
      {
        account: "asset:Furniture",
        name: "Furniture",
        debit: 0,
        credit: 30000,
      },
    ],
  });
  // A sales return of 2 kg rice.
  createNote(db, "credit-note", {
    againstId: sale.id,
    date: "2026-08-01",
    reason: "Damaged",
    lines: [{ index: 0, qty: 2 }],
  });
  return db;
}

describe("cash flow statement (T52)", () => {
  test("operating + investing + financing equals the change in cash and bank", () => {
    const db = trade();
    const cash = (asOf: string) =>
      accountBalances(db, asOf)
        .filter(
          (a) => a.group === "Cash-in-hand" || a.group === "Bank Accounts",
        )
        .reduce((s, a) => s + a.balance, 0);
    for (const [from, to] of [
      ["2026-05-01", "2026-10-26"],
      ["2026-04-01", "2026-06-30"],
      ["2026-07-01", "2026-07-31"],
    ]) {
      const flow = cashFlow(db, from, to);
      const opening = cash(
        new Date(Date.parse(from) - 86_400_000).toISOString().slice(0, 10),
      );
      expect(flow.openingCash).toBe(opening);
      expect(flow.closingCash).toBe(cash(to));
      expect(flow.netChange).toBe(cash(to) - opening);
    }
    const flow = cashFlow(db, "2026-05-01", "2026-10-26");
    // Depreciation is added back and kept out of investing.
    expect(flow.nonCash).toBe(30000);
    expect(flow.investing).toEqual([
      { label: "Purchase of Furniture", amount: -300000 },
    ]);
    expect(flow.financing.map((r) => r.amount).sort((a, b) => a - b)).toEqual([
      -40000, 500000,
    ]);
    const doc = buildReport(db, request("cash-flow"));
    expect(
      doc.sections[3].rows.some(
        (r) => r.cells[0] === "Difference (check the books)",
      ),
    ).toBe(false);
  });

  test("roles without cost visibility can't run cost reports", () => {
    const db = { ...trade(), costs: false };
    for (const report of COST_REPORTS)
      expect(() => buildReport(db, request(report))).toThrow(/can't see/);
    // Other stock reports leave the value columns out.
    const batch = buildReport(db, request("batch-stock"));
    expect(batch.sections[0].columns.some((c) => c.kind === "money")).toBe(
      false,
    );
  });
});

describe("reports pack 2 (T50)", () => {
  test("every report builds", () => {
    const db = { ...trade(), payrollRuns: [] };
    for (const report of REPORT_IDS) buildReport(db, request(report));
  });

  test("inventory valuation balances opening + in − out to closing at FIFO cost", () => {
    const db = trade();
    const doc = buildReport(db, request("stock-valuation"));
    const rows = cells(doc);
    const rice = rows.find((r) => r[1] === "Rice")!;
    // Opening on 1 May: 10 opening + 100 bought = 110 kg.
    expect(rice.slice(3, 5)).toEqual([110, 35000 + 400000]);
    // In: the 2 kg returned at their FIFO cost; out: 60 sold.
    expect(rice[5]).toBe(2);
    expect(rice[7]).toBe(60);
    expect(rice[9]).toBe(52);
    const [, , , , openV, , inV, , outV, , closeV] = rice as number[];
    expect(openV + inV - outV).toBe(closeV);
    const groups = cells(buildReport(db, request("group-stock")));
    expect(groups.map((g) => g[0])).toEqual(["Grains", "Oils", "Pulses"]);
  });

  test("highest selling, slow moving, party stock and negative stock", () => {
    const db = trade();
    const top = cells(buildReport(db, request("top-selling-items")));
    expect(top.map((r) => r[1])).toEqual(["Rice", "Dal"]);
    expect(top[0][3]).toBe(58); // 60 sold less 2 returned
    const slow = cells(buildReport(db, request("slow-moving")));
    // Oil never sold; Dal sold 5 of 20.
    expect(slow.map((r) => r[0])).toContain("Oil");
    expect(slow.find((r) => r[0] === "Oil")![5]).toBe("Never");
    const byParty = cells(
      buildReport(db, request("party-stock", { partyId: "Asha" })),
    );
    expect(byParty.find((r) => r[2] === "Rice")!.slice(4, 7)).toEqual([
      2, 60, -58,
    ]);
    expect(cells(buildReport(db, request("negative-stock")))).toEqual([]);
    // Older books could sell more than was bought; the app now refuses it.
    const oversold = createSale(db, {
      date: "2026-10-01",
      partyId: "Asha",
      lines: [line("Oil", 30, 15000)],
    });
    oversold.lines![0] = { ...oversold.lines![0], qty: 35 };
    const negative = cells(buildReport(db, request("negative-stock")));
    expect(negative.map((r) => [r[0], r[3]])).toEqual([["Oil", -5]]);
  });
});
