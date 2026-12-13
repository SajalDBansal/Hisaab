import { describe, expect, test } from "bun:test";
import {
  DEFAULT_CHEQUE_LAYOUT,
  chequeHtml,
  chequeLayoutProblems,
  splitChequeWords,
} from "../src/print/cheque";
import {
  statementBalanceText,
  statementHtml,
} from "../src/print/statementHtml";
import { blankBooks } from "../src/mock/seed";
import { createPayment, createPurchase } from "../src/mock/db";
import { buildReport } from "../src/reporting";
import type { Party } from "../src/types";

describe("cheque print (T46)", () => {
  test("date boxes, payee, words over two lines, figures and the crossing", () => {
    const html = chequeHtml({
      layout: DEFAULT_CHEQUE_LAYOUT,
      payee: "Gupta & Sons",
      amount: 12345678,
      date: "2026-11-30",
      firmName: "Bansal Traders",
    });
    for (const digit of "30112026".split(""))
      expect(html).toContain(`>${digit}</div>`);
    expect(html).toContain("Gupta &amp; Sons");
    expect(html).toContain("**1,23,456.78/-");
    expect(html).toContain("A/c Payee Only");
    expect(html).toContain("For Bansal Traders");
    expect(html).toContain("@page { size: 202mm 92mm");
    const [one, two] = splitChequeWords(
      "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Seventy Eight Paise Only",
      { ...DEFAULT_CHEQUE_LAYOUT, words: { x: 30, y: 30, width: 60 } },
    );
    expect(two.length).toBeGreaterThan(0);
    expect(`${one} ${two}`).toContain("Fifty Six");
    expect(
      chequeHtml({
        layout: DEFAULT_CHEQUE_LAYOUT,
        payee: "X",
        amount: 100,
        date: "2026-11-30",
        firmName: "F",
        acPayee: false,
      }),
    ).not.toContain("A/c Payee Only");
  });

  test("fields must sit on the leaf", () => {
    expect(chequeLayoutProblems(DEFAULT_CHEQUE_LAYOUT)).toEqual([]);
    expect(
      chequeLayoutProblems({
        ...DEFAULT_CHEQUE_LAYOUT,
        payee: { x: 100, y: 20, width: 150 },
      }),
    ).toEqual(["Payee is outside the cheque."]);
    expect(
      chequeLayoutProblems({ ...DEFAULT_CHEQUE_LAYOUT, fontSize: 30 }),
    ).toEqual(["Type size must be 8 to 16 pt."]);
  });
});

describe("statement of account (T46)", () => {
  test("opening, entries and closing from the party's ledger", () => {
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
    const supplier: Party = {
      id: "s",
      name: "Gupta Wholesale",
      type: "supplier",
      phone: "9000000000",
      city: "Agra",
      stateCode: "09",
      creditDays: 30,
      creditLimit: 0,
      openingBalance: -500000,
      openingDate: "2026-04-01",
      gstin: "09BBBBB1111B1ZL",
    };
    db.parties = [supplier];
    db.items = [
      {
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
        openingStock: 0,
      },
    ];
    const bill = createPurchase(db, {
      date: "2026-05-02",
      partyId: "s",
      lines: [{ itemId: "rice", qty: 100, rate: 4000, gstRate: 5 }],
    });
    createPayment(db, {
      date: "2026-06-01",
      partyId: "s",
      amount: 200000,
      mode: "cheque",
      ledgerId: "cash",
      allocations: [{ voucherId: bill.id, amount: 200000 }],
    });
    const doc = buildReport(db, {
      report: "general-ledger",
      from: "2026-05-01",
      to: "2026-10-26",
      accountKey: "party:s",
      includeNarration: false,
      includeZeroBalances: true,
    });
    const html = statementHtml({
      doc,
      firm: db.firm,
      party: supplier,
      from: "2026-05-01",
      to: "2026-10-26",
    });
    const closing = 500000 + bill.amount - 200000;
    expect(html).toContain("STATEMENT OF ACCOUNT");
    expect(html).toContain("Gupta Wholesale");
    expect(html).toContain("5,000.00 Cr"); // the opening balance
    expect(html).toContain(statementBalanceText(supplier, -closing));
    expect(statementBalanceText(supplier, -closing)).toMatch(
      /^Amount payable to you/,
    );
  });
});
