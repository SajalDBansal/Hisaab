import { describe, expect, test } from "bun:test";
import {
  portalData,
  portalPeriod,
  truncateIp,
  PORTAL_ENTRY_TYPES,
} from "../src/portal";
import { portalHtml } from "../src/print/portalHtml";
import { blankBooks } from "../src/mock/seed";
import { createReceipt, createSale } from "../src/mock/db";
import { FEATURE_KEYS, firmFeatures } from "../src/features";
import type { Item, Party } from "../src/types";

const party = (id: string, name: string, type: Party["type"]): Party => ({
  id,
  name,
  type,
  phone: "9000000000",
  city: "Agra",
  stateCode: "09",
  creditDays: 15,
  creditLimit: 0,
  openingBalance: 0,
  openingDate: "2026-04-01",
});
const rice: Item = {
  id: "rice",
  name: "Rice",
  code: "",
  hsn: "1006",
  group: "",
  taxType: "taxable",
  gstRate: 5,
  unit: "Kg",
  purchasePrice: 4000,
  salePrice: 5000,
  mrp: 0,
  reorderLevel: 0,
  openingStock: 1000,
};

function books() {
  const db = blankBooks(
    {
      id: "f",
      name: "Bansal Traders",
      city: "Mathura",
      stateCode: "09",
      gstRegistration: "regular",
      gstin: "09AAAAA0000A1Z0",
    },
    "2026-10-26",
  );
  db.parties = [
    party("a", "Asha <Stores>", "customer"),
    party("b", "Other Customer", "customer"),
  ];
  db.items = [rice];
  return db;
}

describe("customer/vendor portal (T15)", () => {
  test("the portal is an optional module, off by default", () => {
    expect(FEATURE_KEYS).toContain("portal");
    expect(firmFeatures({}).portal).toBe(false);
  });

  test("view log keeps only the network part of an address", () => {
    expect(truncateIp("203.0.113.77")).toBe("203.0.113.0");
    expect(truncateIp("::ffff:10.1.2.3")).toBe("10.1.2.0");
    expect(truncateIp("2001:db8:abcd:12:1:2:3:4")).toBe("2001:db8:abcd::");
    expect(truncateIp("")).toBeNull();
  });

  test("period: this year to date, never before the books or after today", () => {
    expect(portalPeriod("2026-04-01", "2026-10-26")).toEqual({
      from: "2026-04-01",
      to: "2026-10-26",
    });
    expect(
      portalPeriod("2026-04-01", "2026-10-26", "2025-01-01", "2027-01-01"),
    ).toEqual({ from: "2026-04-01", to: "2026-10-26" });
    expect(
      portalPeriod("2026-04-01", "2026-10-26", "2026-09-01", "2026-08-01"),
    ).toEqual({ from: "2026-08-01", to: "2026-08-01" });
  });

  test("only the party's own ledger and bills, with UPI for what is due", () => {
    const db = books();
    db.invoiceSettings.upiQr = { upiId: "bansal@upi", payeeName: "Bansal" };
    const mine = createSale(db, {
      date: "2026-09-01",
      partyId: "a",
      lines: [{ itemId: "rice", qty: 10, rate: 5000, gstRate: 5 }],
    });
    const paid = createSale(db, {
      date: "2026-09-05",
      partyId: "a",
      lines: [{ itemId: "rice", qty: 2, rate: 5000, gstRate: 5 }],
    });
    createReceipt(db, {
      date: "2026-09-10",
      partyId: "a",
      amount: paid.amount,
      mode: "cash",
      ledgerId: "cash",
      allocations: [{ voucherId: paid.id, amount: paid.amount }],
    });
    const theirs = createSale(db, {
      date: "2026-09-02",
      partyId: "b",
      lines: [{ itemId: "rice", qty: 99, rate: 5000, gstRate: 5 }],
    });
    const data = portalData({ books: db, partyId: "a", asOf: "2026-10-26" });
    expect(data.party.name).toBe("Asha <Stores>");
    expect(data.openBills.map((b) => b.id)).toEqual([mine.id]);
    expect(data.due).toBe(mine.amount);
    expect(data.statement.closing).toBe(mine.amount);
    expect(data.statement.rows.map((r) => r.number)).not.toContain(
      theirs.number,
    );
    expect(data.upi?.link).toContain("pa=bansal%40upi");
    expect(data.upi?.link).toContain(
      `am=${Math.floor(mine.amount / 100)}.${String(mine.amount % 100).padStart(2, "0")}`,
    );
    // Nothing about costs or other parties leaves in the data.
    expect(JSON.stringify(data)).not.toContain("Other Customer");
    expect(JSON.stringify(data)).not.toContain("purchasePrice");

    const html = portalHtml(
      { ...data, expiresAt: "2026-11-25T00:00:00.000Z" },
      "/portal/T",
      { pdf: true },
    );
    expect(html).toContain("Asha &lt;Stores&gt;");
    expect(html).not.toContain("<script");
    expect(html).toContain(`/portal/T/bills/${mine.id}/pdf`);
    expect(html).toContain("Pay with UPI");
  });

  test("no UPI without a UPI id or when nothing is due", () => {
    const db = books();
    const data = portalData({ books: db, partyId: "a", asOf: "2026-10-26" });
    expect(data.due).toBe(0);
    expect(data.upi).toBeNull();
    expect(PORTAL_ENTRY_TYPES).not.toContain("journal");
  });
});
