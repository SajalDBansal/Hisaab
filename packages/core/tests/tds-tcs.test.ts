import { describe, expect, test } from "bun:test";
import type { InvoiceLine, Party } from "../src/types";
import { blankBooks } from "../src/mock/seed";
import { createReceipt, createSale, updateInvoice } from "../src/mock/db";
import { partyBills } from "../src/accounting/bills";
import { postingTotals, voucherPostings } from "../src/accounting/postings";
import { accountBalances } from "../src/accounting/generalLedger";
import { calcInvoice } from "../src/accounting/invoice";
import {
  DEFAULT_TAX_SECTIONS,
  calcTcs,
  firmTaxSections,
  taxSectionsProblem,
} from "../src/accounting/taxSections";
import { buildReport, type ReportRequest } from "../src/reporting";
import { voucherHtml } from "../src/print/voucherHtml";

const customer: Party = {
  id: "c",
  name: "Asha Stores",
  type: "customer",
  phone: "",
  city: "Mathura",
  stateCode: "09",
  creditDays: 30,
  creditLimit: 0,
  openingBalance: 0,
  openingDate: "2026-04-01",
};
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
  db.parties = [customer];
  db.items = [
    {
      id: "scrap",
      name: "Iron scrap",
      code: "",
      hsn: "7204",
      group: "",
      taxType: "taxable",
      gstRate: 18,
      unit: "Kg",
      purchasePrice: 3000,
      salePrice: 4000,
      mrp: 0,
      reorderLevel: 0,
      openingStock: 1000,
      openingCost: 3000,
    },
  ];
  return db;
}
const line = (qty: number): InvoiceLine => ({
  itemId: "scrap",
  qty,
  rate: 4000,
  gstRate: 18,
});
const request = (report: ReportRequest["report"]): ReportRequest => ({
  report,
  from: "2026-04-01",
  to: "2026-10-26",
  includeNarration: false,
  includeZeroBalances: false,
});

describe("TDS receivable on receipts (T28)", () => {
  test("the customer's TDS settles the bill in full and is an asset", () => {
    const db = books();
    const sale = createSale(db, {
      date: "2026-05-01",
      partyId: "c",
      lines: [line(100)],
      charges: [],
    });
    const tds = 4000; // 1% of ₹4,000 taxable
    const receipt = createReceipt(db, {
      date: "2026-05-10",
      partyId: "c",
      amount: sale.amount - tds,
      mode: "bank",
      ledgerId: "cash",
      allocations: [{ voucherId: sale.id, amount: sale.amount }],
      tds: { section: "194Q", rate: 0.1, amount: tds },
    });
    expect(receipt.tds?.amount).toBe(tds);
    expect(postingTotals(voucherPostings(receipt)).balanced).toBe(true);
    expect(
      partyBills(customer, db.vouchers, "2026-10-26").map((b) => b.pending),
    ).toEqual([0]);
    const balance = accountBalances(db).find(
      (a) => a.key === "tds-receivable:194Q",
    );
    expect(balance?.balance).toBe(tds);
    expect(balance?.group).toBe("Duties & Taxes");
    const rows = buildReport(db, request("tds-receivable")).sections[0].rows;
    expect(rows[0].cells.slice(3)).toEqual([
      "194Q",
      0.1,
      sale.amount,
      sale.amount - tds,
      tds,
    ]);
  });
});

describe("TCS on sales (T28)", () => {
  test("only with the module on; added after GST and posted to TCS payable", () => {
    const db = books();
    const input = {
      date: "2026-06-01",
      partyId: "c",
      lines: [line(100)],
      charges: [],
      tcs: { section: "206C(1)", rate: 1 },
    };
    expect(() => createSale(db, input)).toThrow(/switched off/);
    db.firmFeatures = { features: { tcs: true }, version: 1 };
    const sale = createSale(db, input);
    const bill = calcInvoice({ lines: sale.lines ?? [], interState: false });
    expect(sale.tcs).toEqual({
      section: "206C(1)",
      rate: 1,
      amount: calcTcs(bill.grandTotal, 1),
    });
    expect(sale.amount).toBe(bill.grandTotal + sale.tcs!.amount);
    const postings = voucherPostings(sale);
    expect(postingTotals(postings).balanced).toBe(true);
    expect(postings.find((p) => p.account === "tcs:206C(1)")?.credit).toBe(
      sale.tcs!.amount,
    );
    // GST stays on the bill's taxable value only.
    const tax = buildReport(db, request("tax-summary"));
    expect(JSON.stringify(tax.sections)).not.toContain(
      String(sale.tcs!.amount + bill.taxable),
    );
    const tcsRows = buildReport(db, request("tcs-payable")).sections[0].rows;
    expect(tcsRows[0].cells.slice(5)).toEqual([
      bill.grandTotal,
      sale.tcs!.amount,
      sale.amount,
    ]);
    // An edit keeps TCS at its rate on the new total; null clears it.
    const edited = updateInvoice(
      db,
      sale.id,
      { ...input, tcs: undefined, lines: [line(50)] },
      "2026-06-02T00:00:00.000Z",
    );
    const half = calcInvoice({ lines: edited.lines ?? [], interState: false });
    expect(edited.amount).toBe(half.grandTotal + calcTcs(half.grandTotal, 1));
    const cleared = updateInvoice(
      db,
      sale.id,
      { ...input, tcs: null, lines: [line(50)] },
      "2026-06-03T00:00:00.000Z",
    );
    expect(cleared.tcs).toBeUndefined();
    expect(cleared.amount).toBe(half.grandTotal);
  });

  test("the bill prints the TCS after GST", () => {
    const db = books();
    db.firmFeatures = { features: { tcs: true }, version: 1 };
    const sale = createSale(db, {
      date: "2026-06-01",
      partyId: "c",
      lines: [line(10)],
      charges: [],
      tcs: { section: "206C(1)", rate: 1 },
    });
    const { html } = voucherHtml({
      voucher: sale,
      firm: db.firm,
      party: customer,
      items: db.items,
      settings: db.invoiceSettings,
    } as Parameters<typeof voucherHtml>[0]);
    expect(html).toContain("TCS u/s 206C(1) @ 1%");
  });
});

describe("tax sections master (T29)", () => {
  test("common sections by default; codes unique per kind", () => {
    expect(firmTaxSections(undefined)).toBe(DEFAULT_TAX_SECTIONS);
    expect(
      DEFAULT_TAX_SECTIONS.filter((s) => s.kind === "tcs").map(
        (s) => s.section,
      ),
    ).toContain("206C(1H)");
    expect(taxSectionsProblem(DEFAULT_TAX_SECTIONS)).toBeNull();
    expect(
      taxSectionsProblem([...DEFAULT_TAX_SECTIONS, DEFAULT_TAX_SECTIONS[0]]),
    ).toMatch(/twice/);
    expect(
      taxSectionsProblem([{ ...DEFAULT_TAX_SECTIONS[0], rate: 120 }]),
    ).toMatch(/0 to 100/);
  });
});
