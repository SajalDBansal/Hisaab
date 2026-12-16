import { describe, expect, test } from "bun:test";
import { buildSeed } from "../src/mock/seed";
import { isPosted } from "../src/accounting/bills";
import { voucherPostings } from "../src/accounting/postings";
import {
  tallyAmount,
  tallyXml,
  TallyExportError,
  xmlText,
} from "../src/accounting/tallyXml";

interface Node {
  tag: string;
  attrs: Record<string, string>;
  children: Node[];
  text: string;
}

const ENTITY: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};
const decode = (s: string) => {
  if (/&(?!(amp|lt|gt|quot|apos);)/.test(s) || /</.test(s))
    throw new Error(`Bad text: ${s.slice(0, 60)}`);
  // eslint-disable-next-line no-control-regex -- XML 1.0 forbids these characters
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(s))
    throw new Error("Control character");
  return s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITY[e]!);
};

/** A strict little XML reader: throws on anything not well-formed. */
function parse(xml: string): Node {
  const root: Node = { tag: "#root", attrs: {}, children: [], text: "" };
  const stack = [root];
  const token =
    /<\?[^>]*\?>|<(\/?)([A-Za-z][\w.:-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|([^<]+)/gy;
  let at = 0;
  for (let m = token.exec(xml); m; m = token.exec(xml)) {
    at = token.lastIndex;
    const [, close, tag, attrText, selfClose, text] = m;
    const top = stack[stack.length - 1]!;
    if (text !== undefined) {
      top.text += decode(text);
      continue;
    }
    if (!tag) continue; // declaration
    if (close) {
      if (top.tag !== tag) throw new Error(`</${tag}> closes <${top.tag}>`);
      stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of (attrText ?? "").matchAll(/([\w:.-]+)="([^"]*)"/g))
      attrs[a[1]!] = decode(a[2]!);
    const node: Node = { tag, attrs, children: [], text: "" };
    top.children.push(node);
    if (!selfClose) stack.push(node);
  }
  if (at !== xml.length) throw new Error(`Not XML at ${at}`);
  if (stack.length !== 1) throw new Error("Unclosed elements");
  if (root.children.length !== 1) throw new Error("One root element");
  return root.children[0]!;
}

const all = (n: Node, tag: string): Node[] =>
  n.children.flatMap((c) => [...(c.tag === tag ? [c] : []), ...all(c, tag)]);
const kids = (n: Node, tag: string) => n.children.filter((c) => c.tag === tag);
const val = (n: Node, tag: string) => kids(n, tag)[0]?.text ?? "";
const paise = (s: string) => Math.round(Number(s) * 100);

const AS_OF = "2026-12-14";
const PERIOD = { from: "2026-04-01", to: AS_OF };

describe("Tally XML export (T66)", () => {
  test("amounts and text", () => {
    expect(tallyAmount(-123456)).toBe("-1234.56");
    expect(tallyAmount(5)).toBe("0.05");
    expect(tallyAmount(0)).toBe("0.00");
    expect(xmlText(`A & B <"C's">\u0004`)).toBe(
      "A &amp; B &lt;&quot;C&apos;s&quot;&gt;",
    );
    expect(() =>
      tallyXml(buildSeed(AS_OF), {
        from: "2026-05-01",
        to: "2026-04-01",
        part: "both",
      }),
    ).toThrow(TallyExportError);
  });

  test("masters and vouchers: well-formed, balanced, every name a master", () => {
    const db = buildSeed(AS_OF);
    db.parties[0]!.name = `Sharma & Sons <"Agra">`;
    const out = tallyXml(db, { ...PERIOD, part: "both" });
    expect(out.warnings).toEqual([]);
    const env = parse(out.xml);
    expect(env.tag).toBe("ENVELOPE");
    expect(val(kids(env, "HEADER")[0]!, "TALLYREQUEST")).toBe("Import Data");
    const desc = all(env, "REQUESTDESC")[0]!;
    expect(val(desc, "REPORTNAME")).toBe("Vouchers");
    expect(val(kids(desc, "STATICVARIABLES")[0]!, "SVCURRENTCOMPANY")).toBe(
      db.firm.name,
    );

    const ledgerNames = new Set(all(env, "LEDGER").map((l) => l.attrs.NAME));
    expect(ledgerNames.has(`Sharma & Sons <"Agra">`)).toBe(true);
    const itemNames = new Set(all(env, "STOCKITEM").map((l) => l.attrs.NAME));
    for (const n of all(env, "LEDGERNAME"))
      expect(ledgerNames).toContain(n.text);
    for (const n of all(env, "PARTYLEDGERNAME"))
      expect(ledgerNames).toContain(n.text);
    for (const n of all(env, "STOCKITEMNAME"))
      expect(itemNames).toContain(n.text);
    for (const n of all(env, "BASEUNITS"))
      expect(all(env, "UNIT").map((u) => u.attrs.NAME)).toContain(n.text);

    // Openings agree: ledgers (capital balances them) plus opening stock.
    const openings =
      all(env, "LEDGER").reduce(
        (s, l) => s + paise(val(l, "OPENINGBALANCE") || "0"),
        0,
      ) +
      all(env, "STOCKITEM").reduce(
        (s, l) => s + paise(val(l, "OPENINGVALUE") || "0"),
        0,
      );
    expect(openings).toBe(0);

    const expected = db.vouchers.filter(
      (v) =>
        isPosted(v) &&
        v.date >= PERIOD.from &&
        v.date <= PERIOD.to &&
        voucherPostings(v).some((p) => p.debit || p.credit),
    );
    const vouchers = all(env, "VOUCHER");
    expect(vouchers.length).toBe(expected.length);
    expect(out.vouchers).toBe(expected.length);
    const types = new Set(vouchers.map((v) => v.attrs.VCHTYPE));
    for (const t of ["Sales", "Purchase", "Receipt", "Payment", "Journal"])
      expect(types).toContain(t);

    for (const v of vouchers) {
      expect(val(v, "DATE")).toMatch(/^\d{8}$/);
      const entries = [
        ...kids(v, "LEDGERENTRIES.LIST"),
        ...kids(v, "ALLLEDGERENTRIES.LIST"),
        ...kids(v, "ALLINVENTORYENTRIES.LIST"),
      ];
      let sum = 0;
      for (const e of entries) {
        const amount = paise(val(e, "AMOUNT"));
        sum += amount;
        expect(val(e, "ISDEEMEDPOSITIVE")).toBe(amount < 0 ? "Yes" : "No");
        const bills = kids(e, "BILLALLOCATIONS.LIST");
        if (bills.length)
          expect(bills.reduce((s, b) => s + paise(val(b, "AMOUNT")), 0)).toBe(
            amount,
          );
        const allocs = kids(e, "ACCOUNTINGALLOCATIONS.LIST");
        if (e.tag === "ALLINVENTORYENTRIES.LIST")
          expect(allocs.reduce((s, b) => s + paise(val(b, "AMOUNT")), 0)).toBe(
            amount,
          );
      }
      expect(sum).toBe(0);
    }
  });

  test("one sales invoice in Tally's item-invoice shape", () => {
    const db = buildSeed(AS_OF);
    const sale = db.vouchers.find(
      (v) =>
        v.type === "sale" &&
        isPosted(v) &&
        v.date >= PERIOD.from &&
        (v.lines?.length ?? 0) > 0,
    )!;
    const env = parse(tallyXml(db, { ...PERIOD, part: "vouchers" }).xml);
    expect(all(env, "LEDGER")).toHaveLength(0);
    const v = all(env, "VOUCHER").find(
      (x) => val(x, "VOUCHERNUMBER") === sale.number,
    )!;
    expect(v.attrs).toMatchObject({
      VCHTYPE: "Sales",
      ACTION: "Create",
      OBJVIEW: "Invoice Voucher View",
    });
    expect(val(v, "VOUCHERTYPENAME")).toBe("Sales");
    expect(val(v, "PERSISTEDVIEW")).toBe("Invoice Voucher View");
    expect(val(v, "ISINVOICE")).toBe("Yes");
    expect(val(v, "DATE")).toBe(sale.date.replace(/-/g, ""));
    const party = db.parties.find((p) => p.id === sale.partyId)!;
    expect(val(v, "PARTYLEDGERNAME")).toBe(party.name);

    const [first] = kids(v, "LEDGERENTRIES.LIST");
    expect(val(first!, "LEDGERNAME")).toBe(party.name);
    expect(val(first!, "ISPARTYLEDGER")).toBe("Yes");
    expect(val(first!, "AMOUNT")).toBe(tallyAmount(-sale.amount));
    const bill = kids(first!, "BILLALLOCATIONS.LIST")[0]!;
    expect(val(bill, "BILLTYPE")).toBe("New Ref");
    expect(val(bill, "NAME")).toBe(sale.number);

    const inv = kids(v, "ALLINVENTORYENTRIES.LIST");
    expect(inv).toHaveLength(sale.lines!.length);
    const item = db.items.find((i) => i.id === sale.lines![0]!.itemId)!;
    expect(val(inv[0]!, "STOCKITEMNAME")).toBe(item.name);
    expect(val(inv[0]!, "ISDEEMEDPOSITIVE")).toBe("No");
    expect(val(inv[0]!, "ACTUALQTY")).toMatch(new RegExp(` ${item.unit}$`));
    expect(val(inv[0]!, "RATE")).toMatch(
      new RegExp(`^\\d+\\.\\d\\d/${item.unit}$`),
    );
    expect(
      val(kids(inv[0]!, "ACCOUNTINGALLOCATIONS.LIST")[0]!, "LEDGERNAME"),
    ).toBe("Sales");
    const taxes = kids(v, "LEDGERENTRIES.LIST").map((e) =>
      val(e, "LEDGERNAME"),
    );
    expect(taxes.some((n) => /^Output (CGST|IGST)$/.test(n))).toBe(true);
  });

  test("masters only: GST ledgers under Duties & Taxes, parties bill-wise", () => {
    const db = buildSeed(AS_OF);
    const out = tallyXml(db, { ...PERIOD, part: "masters" });
    const env = parse(out.xml);
    expect(val(all(env, "REQUESTDESC")[0]!, "REPORTNAME")).toBe("All Masters");
    expect(all(env, "VOUCHER")).toHaveLength(0);
    const ledger = (name: string) =>
      all(env, "LEDGER").find((l) => l.attrs.NAME === name)!;
    expect(val(ledger("Output CGST"), "PARENT")).toBe("Duties & Taxes");
    expect(val(ledger("Output CGST"), "GSTDUTYHEAD")).toBe("CGST");
    const gstParty = db.parties.find((p) => p.gstin)!;
    expect(val(ledger(gstParty.name), "PARTYGSTIN")).toBe(gstParty.gstin!);
    expect(val(ledger(gstParty.name), "ISBILLWISEON")).toBe("Yes");
    expect(val(ledger(gstParty.name), "PARENT")).toMatch(
      /^Sundry (Debtors|Creditors)$/,
    );
    // The demo's cash account is called "Cash-in-hand", Tally's group name.
    const cash = db.ledgers.find((l) => l.kind === "cash")!;
    expect(cash.name).toBe("Cash-in-hand");
    expect(val(ledger("Cash-in-hand A/c"), "PARENT")).toBe("Cash-in-Hand");
    const taxed = db.items.findIndex(
      (i) => i.taxType === "taxable" && i.gstRate === 18,
    );
    const rates = all(all(env, "STOCKITEM")[taxed]!, "RATEDETAILS.LIST");
    expect(
      rates.map((r) => [val(r, "GSTRATEDUTYHEAD"), val(r, "GSTRATE")]),
    ).toEqual([
      ["CGST", "9"],
      ["SGST/UTGST", "9"],
      ["IGST", "18"],
    ]);
    const item = all(env, "STOCKITEM")[0]!;
    expect(val(kids(item, "GSTDETAILS.LIST")[0]!, "HSNCODE")).toBe(
      db.items[0]!.hsn,
    );
  });

  test("warns when vouchers before the period are left out", () => {
    const late = { from: "2026-12-01", to: AS_OF };
    const db = buildSeed(AS_OF);
    expect(tallyXml(db, { ...late, part: "both" }).warnings).toHaveLength(1);
    expect(tallyXml(db, { ...late, part: "vouchers" }).warnings).toEqual([]);
  });
});
