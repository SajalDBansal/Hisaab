import { describe, expect, test } from "bun:test";
import {
  SAMPLE_BILL_SCAN,
  matchItem,
  matchKey,
  reviewBillScan,
  scanPaise,
  type RawBillScan,
  type ScanItem,
} from "../src/billScan";
import { gstinCheckOk } from "../src/validation";

const parties = [
  { id: "s1", name: "Mathura Oil Mills", gstin: "09AAEFM2210K1ZH" },
  { id: "s2", name: "Mehta & Sons Pvt. Ltd.", gstin: null },
];
const items: ScanItem[] = [
  {
    id: "i1",
    name: "Fortune Mustard Oil 1 L",
    code: "FMO-1L",
    hsn: "1514",
    unit: "Nos",
    gstRate: 5,
  },
  {
    id: "i6",
    name: "Philips LED Bulb 9W",
    code: "PLB-9",
    hsn: "8539",
    unit: "Nos",
    gstRate: 18,
  },
];
const ctx = { firmStateCode: "09", today: "2026-12-13", parties, items };
const bill = (over: Partial<RawBillScan> = {}): RawBillScan => ({
  ...SAMPLE_BILL_SCAN,
  ...over,
});
const fields = (r: ReturnType<typeof reviewBillScan>) =>
  r.warnings.map((w) => w.field);

describe("AI bill scanning (doc 37, T69)", () => {
  test("rupees become whole paise", () => {
    expect(scanPaise(1234.5)).toBe(123450);
    expect(scanPaise(2827.2)).toBe(282720);
    expect(scanPaise(-0.4)).toBe(-40);
    expect(scanPaise(null)).toBeNull();
    expect(scanPaise(Number.NaN)).toBeNull();
  });

  test("the sample bill matches the demo supplier and items, and its totals agree", () => {
    expect(gstinCheckOk("09AAEFM2210K1ZH")).toBe(true);
    const r = reviewBillScan(SAMPLE_BILL_SCAN, ctx);
    expect(r.supplier).toMatchObject({ partyId: "s1", matchedBy: "gstin" });
    expect(r.date).toBe("2026-12-02");
    expect(r.supplierInvoiceNo).toBe("MOM/2026/0418");
    expect(r.interState).toBe(false);
    expect(r.lines.map((l) => [l.itemId, l.matchedBy])).toEqual([
      ["i1", "code"],
      ["i6", "name"],
      [undefined, undefined],
    ]);
    expect(r.lines[1]).toMatchObject({
      qty: 48,
      rate: 6200,
      discountPercent: 5,
      gstRate: 18,
    });
    expect(r.charges).toEqual([
      { name: "Freight", amount: 25000, gstRate: 18 },
    ]);
    expect(r.totals.printed).toBe(r.totals.computed);
    // Flagged: the unknown item, its doubtful line, its unit is not checked (no item), the unsure date.
    expect(fields(r).sort()).toEqual(["date", "lines.2", "lines.2.itemId"]);
  });

  test("a wrong GSTIN is flagged and never used to match", () => {
    const r = reviewBillScan(bill({ supplierGstin: "09AAEFM2210K1ZJ" }), ctx);
    expect(fields(r)).toContain("supplier.gstin");
    // Falls back to the name, which has the right GSTIN in the books.
    expect(r.supplier.partyId).toBe("s1");
    expect(r.supplier.matchedBy).toBe("name");
  });

  test("same name with a different valid GSTIN is not picked", () => {
    const other = "27AAPFU0939F1ZV";
    const r = reviewBillScan(bill({ supplierGstin: other }), ctx);
    expect(r.supplier.partyId).toBeUndefined();
    expect(r.interState).toBe(true);
    expect(r.warnings.find((w) => w.field === "supplier")?.message).toContain(
      "09AAEFM2210K1ZH",
    );
  });

  test("names match without punctuation or company endings", () => {
    expect(matchKey("M/s. Mehta & Sons Pvt. Ltd.")).toBe(
      matchKey("Mehta and Sons"),
    );
    const r = reviewBillScan(
      bill({
        supplierName: "MEHTA AND SONS PRIVATE LIMITED",
        supplierGstin: null,
      }),
      ctx,
    );
    expect(r.supplier.partyId).toBe("s2");
  });

  test("totals that don't add up are flagged, not fixed", () => {
    const r = reviewBillScan(bill({ total: 9999 }), ctx);
    expect(r.totals.printed).toBe(999900);
    expect(r.totals.computed).not.toBe(999900);
    expect(fields(r)).toContain("totals");
  });

  test("a line whose qty × rate isn't its printed amount is flagged", () => {
    const lines = SAMPLE_BILL_SCAN.lines.map((l, i) =>
      i === 0 ? { ...l, rate: 16 } : l,
    );
    expect(fields(reviewBillScan(bill({ lines }), ctx))).toContain(
      "lines.0.rate",
    );
  });

  test("unknown items get close suggestions; an HSN only one item has matches", () => {
    expect(
      matchItem({ description: "Philips 9W LED bulb (cool day)" }, items),
    ).toEqual({ suggestions: ["i6"] });
    expect(
      matchItem({ description: "Kachi Ghani oil", hsn: "1514" }, items),
    ).toMatchObject({ itemId: "i1", matchedBy: "hsn" });
    expect(matchItem({ description: "Pencil" }, items)).toEqual({
      suggestions: [],
    });
    // Sharing only a size ("1 kg") is not a match.
    const salt: ScanItem = {
      ...(items[0] as ScanItem),
      id: "i4",
      name: "Tata Salt 1 kg",
      code: "",
    };
    expect(
      matchItem({ description: "Surf Excel Easy Wash 1 kg" }, [salt]),
    ).toEqual({ suggestions: [] });
  });

  test("old or unread GST rates and odd dates are flagged", () => {
    const lines = SAMPLE_BILL_SCAN.lines.map((l, i) =>
      i === 0 ? { ...l, gstRate: 12 } : i === 1 ? { ...l, gstRate: 5 } : l,
    );
    const r = reviewBillScan(
      bill({ lines, invoiceDate: "2026-02-30", unsure: [] }),
      ctx,
    );
    expect(r.lines[0].gstRate).toBeUndefined();
    expect(fields(r)).toEqual(
      expect.arrayContaining(["lines.0.gstRate", "lines.1.gstRate", "date"]),
    );
    expect(r.date).toBeUndefined();
    const future = reviewBillScan(bill({ invoiceDate: "2027-01-05" }), ctx);
    expect(future.warnings.some((w) => w.message.includes("future"))).toBe(
      true,
    );
  });

  test("something that isn't a bill is said so", () => {
    const r = reviewBillScan(
      bill({ isBill: false, lines: [], charges: [], total: null }),
      ctx,
    );
    expect(fields(r)).toEqual(expect.arrayContaining(["file", "lines"]));
  });
});
