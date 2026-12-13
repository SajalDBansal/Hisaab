import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import {
  entryImportLogCsv,
  entryImportTemplate,
  guessParty,
  guessStatementMapping,
  importDate,
  importPaise,
  mappingProblem,
  parseCsvTable,
  prepareEntryImport,
  readStatement,
  readTable,
  readXlsxTable,
  statementFingerprints,
  suggestMatches,
  tableXlsx,
  TableError,
  type EntryImportLookup,
  type MatchCandidate,
} from "../src/imports";

const P1 = "00000000-0000-4000-8000-000000000001";
const P2 = "00000000-0000-4000-8000-000000000002";
const CASH = "00000000-0000-4000-8000-0000000000c1";
const BANK = "00000000-0000-4000-8000-0000000000b1";
const ITEM = "00000000-0000-4000-8000-0000000000a1";

const lookup: EntryImportLookup = {
  parties: [
    { id: P1, name: "Rajesh Traders", type: "customer" },
    { id: P2, name: "Gupta Supplies", type: "supplier" },
  ],
  ledgers: [
    { id: CASH, name: "Cash", kind: "cash" },
    { id: BANK, name: "HDFC Current", shortName: "HDFC ··4521", kind: "bank" },
  ],
  items: [{ id: ITEM, name: "Basmati Rice 25kg", code: "RICE25", gstRate: 5 }],
};

describe("reading sheets (doc 37, T44/T68)", () => {
  test("CSV: quotes, escaped quotes, CRLF, BOM, blank rows", () => {
    const rows = parseCsvTable(
      '\uFEFFdate,party,amount\r\n2026-04-05,"Rajesh, Traders","1,250.50"\r\n\r\n"a ""b""",x,\n',
    );
    expect(rows).toEqual([
      ["date", "party", "amount"],
      ["2026-04-05", "Rajesh, Traders", "1,250.50"],
      ['a "b"', "x"],
    ]);
  });
  test("CSV: bad quoting is refused, never guessed", () => {
    expect(() => parseCsvTable('a,b"c\n')).toThrow(TableError);
    expect(() => parseCsvTable('"open,b\n')).toThrow(TableError);
    expect(() => parseCsvTable('"a"b,c\n')).toThrow(TableError);
  });
  test("xlsx: our own template reads back; a deflated workbook with shared strings too", () => {
    const own = tableXlsx("Receipts", [
      ["date", "party"],
      ["2026-04-05", "R & S <Co>"],
    ]);
    expect(readXlsxTable(own)).toEqual([
      ["date", "party"],
      ["2026-04-05", "R & S <Co>"],
    ]);
    // As Excel saves it: deflated, shared strings, a date as a number, a gap.
    const zip = zipSync({
      "xl/workbook.xml": strToU8(
        '<workbook><sheets><sheet name="S" sheetId="1" r:id="rId7"/></sheets></workbook>',
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships><Relationship Id="rId7" Target="worksheets/data.xml"/></Relationships>',
      ),
      "xl/sharedStrings.xml": strToU8(
        "<sst><si><t>date</t></si><si><r><t>par</t></r><r><t>ty</t></r></si><si><t>amount</t></si><si><t>Rajesh Traders</t></si></sst>",
      ),
      "xl/worksheets/data.xml": strToU8(
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
          '<row r="2"><c r="A2"><v>46117</v></c><c r="B2" t="s"><v>3</v></c><c r="C2"><v>1250.5</v></c></row>' +
          '<row r="4"><c r="C4"><v>0.30000000000000004</v></c></row></sheetData></worksheet>',
      ),
    });
    const rows = readTable("statement.XLSX", zip);
    expect(rows).toEqual([
      ["date", "party", "amount"],
      ["46117", "Rajesh Traders", "1250.5"],
      ["", "", "0.3"],
    ]);
    expect(importDate("46117")).toBe("2026-04-05");
    expect(() => readTable("x.pdf", zip)).toThrow(TableError);
    expect(() => readXlsxTable(strToU8("not a zip"))).toThrow(TableError);
  });
  test("dates are day first; amounts are rupees with at most 2 decimals", () => {
    expect(importDate("05-04-2026")).toBe("2026-04-05");
    expect(importDate("05/04/26")).toBe("2026-04-05");
    expect(importDate("05 Apr 2026")).toBe("2026-04-05");
    expect(importDate("05-APR-2026 10:15")).toBe("2026-04-05");
    expect(importDate("31-02-2026")).toBeNull();
    expect(importDate("tomorrow")).toBeNull();
    expect(importPaise("₹ 1,250.5")).toBe(125050);
    expect(importPaise("12.345")).toBeNull();
    expect(importPaise("-5")).toBeNull();
  });
});

describe("rows become single-entry inputs", () => {
  test("receipts: party, account and mode from names; problems per row", () => {
    const plan = prepareEntryImport(
      "receipt",
      [
        ["Date", "Party", "Amount", "Mode", "Account", "Reference"],
        ["05-04-2026", "rajesh  traders", "1,200", "", "", ""],
        [
          "2026-04-06",
          "Rajesh Traders",
          "500",
          "neft",
          "HDFC ··4521",
          "UTR991",
        ],
        ["2026-04-06", "Nobody", "500", "", "", ""],
        ["2026-04-06", "Rajesh Traders", "500", "cash", "HDFC Current", ""],
      ],
      lookup,
    );
    expect(plan.problem).toBeUndefined();
    expect(plan.groups.map((g) => g.key)).toEqual([
      "row:2",
      "row:3",
      "row:4",
      "row:5",
    ]);
    expect(plan.groups[0]?.input).toEqual({
      partyId: P1,
      date: "2026-04-05",
      amount: 120000,
      mode: "cash",
      ledgerId: CASH,
      reference: undefined,
      allocations: [],
      narration: undefined,
    });
    expect(plan.groups[1]?.input).toMatchObject({
      mode: "bank",
      ledgerId: BANK,
      reference: "UTR991",
    });
    expect(plan.groups[2]?.problem).toMatchObject({ row: 4, field: "party" });
    expect(plan.groups[3]?.problem).toMatchObject({ row: 5, field: "mode" });
  });
  test("a missing column stops the whole sheet", () => {
    const plan = prepareEntryImport(
      "payment",
      [
        ["date", "amount"],
        ["2026-04-05", "1"],
      ],
      lookup,
    );
    expect(plan.problem).toContain("party");
  });
  test("sales: rows with one ref make one bill; item rate and GST", () => {
    const plan = prepareEntryImport(
      "sale",
      [
        ["ref", "date", "party", "item", "qty", "rate", "gstRate", "discount%"],
        ["A1", "2026-04-05", "Rajesh Traders", "RICE25", "2", "1500", "", ""],
        [
          "A1",
          "2026-04-05",
          "",
          "Basmati Rice 25kg",
          "1.5",
          "1400",
          "5%",
          "10",
        ],
        ["A2", "2026-04-05", "Gupta Supplies", "RICE25", "1", "100", "", ""],
        ["A3", "2026-04-05", "Rajesh Traders", "RICE25", "1", "100", "12", ""],
      ],
      lookup,
    );
    expect(plan.groups).toHaveLength(3);
    const [a1, a2, a3] = plan.groups;
    expect(a1?.rows).toEqual([2, 3]);
    expect(a1?.input).toEqual({
      partyId: P1,
      date: "2026-04-05",
      lines: [
        { itemId: ITEM, qty: 2, rate: 150000, gstRate: 5 },
        {
          itemId: ITEM,
          qty: 1.5,
          rate: 140000,
          gstRate: 5,
          discountPercent: 10,
        },
      ],
      charges: [],
      narration: undefined,
    });
    expect(a2?.problem?.message).toContain("supplier");
    expect(a3?.problem).toMatchObject({ row: 5, field: "gstRate" });
  });
  test("journals: lines by ref must balance; accounts by name or kind", () => {
    const plan = prepareEntryImport(
      "journal",
      [
        ["ref", "date", "account", "debit", "credit", "narration"],
        ["J1", "2026-04-05", "Expense: Rent", "5000", "", "April rent"],
        ["J1", "2026-04-05", "HDFC Current", "", "5000", ""],
        ["J2", "2026-04-05", "Capital", "100", "", ""],
        ["J2", "2026-04-05", "Rajesh Traders", "", "90", ""],
      ],
      lookup,
    );
    expect(plan.groups[0]?.input).toEqual({
      date: "2026-04-05",
      lines: [
        { account: "expense:Rent", name: "Rent", debit: 500000, credit: 0 },
        {
          account: `ledger:${BANK}`,
          name: "HDFC Current",
          debit: 0,
          credit: 500000,
        },
      ],
      narration: "April rent",
    });
    expect(plan.groups[1]?.problem?.message).toContain("don't match");
  });
  test("templates and the per-row log", () => {
    const t = entryImportTemplate("expense");
    expect(t.header).toEqual([
      "date",
      "head",
      "amount",
      "mode",
      "account",
      "narration",
    ]);
    expect(readXlsxTable(t.xlsx())).toEqual([t.header]);
    const log = entryImportLogCsv([
      {
        rows: [2],
        status: "created",
        label: "Rent",
        voucherNumber: "EX/26-27/0001",
      },
      { rows: [3, 4], status: "failed", message: "=bad" },
    ]);
    expect(log).toContain("EX/26-27/0001");
    expect(log).toContain('"\'=bad"');
  });
});

describe("bank statements (doc 37, T45)", () => {
  const hdfc = [
    ["HDFC BANK Ltd."],
    ["Account No : 50100012345678"],
    [],
    [
      "Date",
      "Narration",
      "Chq./Ref.No.",
      "Value Dt",
      "Withdrawal Amt.",
      "Deposit Amt.",
      "Closing Balance",
    ],
    [
      "05/04/26",
      "NEFT CR-RAJESH TRADERS-INV 12",
      "000000556677",
      "05/04/26",
      "",
      "1,200.00",
      "11,200.00",
    ],
    [
      "06/04/26",
      "CHQ PAID-GUPTA SUPPLIES",
      "000123",
      "06/04/26",
      "500.00",
      "",
      "10,700.00",
    ],
    ["06/04/26", "SMS CHARGES", "", "06/04/26", "17.70", "", "10,682.30"],
    ["", "*** End of statement ***"],
  ];
  test("the header row and columns are found under the bank's preamble", () => {
    const mapping = guessStatementMapping(hdfc);
    expect(mapping.headerRow).toBe(3);
    expect(mapping.columns).toEqual({
      date: 0,
      narration: 1,
      reference: 2,
      debit: 4,
      credit: 5,
      balance: 6,
    });
    expect(mappingProblem(mapping)).toBe("");
    const read = readStatement(hdfc, mapping);
    expect(read.problems).toEqual([]);
    expect(
      read.lines.map((l) => [l.date, l.debit, l.credit, l.reference]),
    ).toEqual([
      ["2026-04-05", 0, 120000, "556677"],
      ["2026-04-06", 50000, 0, "123"],
      ["2026-04-06", 1770, 0, ""],
    ]);
  });
  test("one signed amount column, or with a Dr/Cr column", () => {
    const single = [
      ["Txn Date", "Description", "Amount", "Dr/Cr"],
      ["2026-04-05", "UPI", "250.00", "DR"],
      ["2026-04-06", "Interest", "12.00", "CR"],
    ];
    expect(
      readStatement(single, guessStatementMapping(single)).lines.map((l) => [
        l.debit,
        l.credit,
      ]),
    ).toEqual([
      [25000, 0],
      [0, 1200],
    ]);
    const signed = [
      ["Date", "Amount"],
      ["2026-04-05", "-250"],
      ["2026-04-05", "(10.00)"],
      ["2026-04-05", "99 Cr"],
    ];
    expect(
      readStatement(signed, guessStatementMapping(signed)).lines.map(
        (l) => l.credit - l.debit,
      ),
    ).toEqual([-25000, -1000, 9900]);
  });
  test("identical lines in one file get different fingerprints", () => {
    const line = {
      lineNo: 1,
      date: "2026-04-05",
      narration: "Fee",
      reference: "",
      debit: 100,
      credit: 0,
      balance: null,
    };
    const [a, b] = statementFingerprints([line, { ...line, lineNo: 2 }]);
    expect(a).not.toBe(b);
    expect(statementFingerprints([line])[0]).toBe(a);
  });
  test("matching: amount and direction, date window, reference first, each entry once", () => {
    const candidates: MatchCandidate[] = [
      {
        voucherId: "r1",
        number: "R/1",
        type: "receipt",
        date: "2026-04-04",
        amount: 120000,
        label: "Rajesh",
      },
      {
        voucherId: "r2",
        number: "R/2",
        type: "receipt",
        date: "2026-04-05",
        amount: 120000,
        reference: "556677",
        label: "Rajesh",
      },
      {
        voucherId: "p1",
        number: "P/1",
        type: "payment",
        date: "2026-03-20",
        amount: -50000,
        label: "Gupta",
      },
      {
        voucherId: "p2",
        number: "P/2",
        type: "payment",
        date: "2026-04-06",
        amount: -1770,
        clearedOn: "2026-04-06",
        label: "Bank",
      },
    ];
    const lines = [
      {
        id: "l1",
        date: "2026-04-05",
        debit: 0,
        credit: 120000,
        reference: "",
        narration: "NEFT 556677",
        status: "open" as const,
      },
      {
        id: "l2",
        date: "2026-04-05",
        debit: 0,
        credit: 120000,
        reference: "",
        narration: "",
        status: "open" as const,
      },
      {
        id: "l3",
        date: "2026-04-06",
        debit: 50000,
        credit: 0,
        reference: "",
        narration: "",
        status: "open" as const,
      },
      {
        id: "l4",
        date: "2026-04-06",
        debit: 1770,
        credit: 0,
        reference: "",
        narration: "",
        status: "open" as const,
      },
    ];
    const s = suggestMatches(lines, candidates);
    expect(s.get("l1")).toBe("r2");
    expect(s.get("l2")).toBe("r1");
    expect(s.has("l3")).toBe(false); // 17 days apart
    expect(s.has("l4")).toBe(false); // already cleared
    // A line already matched keeps its entry out of the suggestions.
    const again = suggestMatches(
      [{ ...lines[0]!, status: "matched", voucherId: "r2" }, lines[1]!],
      candidates,
    );
    expect(again.get("l2")).toBe("r1");
  });
  test("a party named in the narration", () => {
    expect(
      guessParty("NEFT CR-RAJESH TRADERS-INV 12", lookup.parties)?.id,
    ).toBe(P1);
    expect(guessParty("ATM WDL", lookup.parties)).toBeUndefined();
  });
});
