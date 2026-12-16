/**
 * Tally export (doc 37, T66): the books as Tally XML for Import in TallyPrime
 * or Tally.ERP 9. Export only; nothing comes back from Tally.
 *
 * Masters: groups the firm added (Other Current Assets/Liabilities), a ledger
 * for every account the books use (parties under Sundry Debtors/Creditors,
 * cash/bank, sales, purchase, returns, GST and TDS/TCS under Duties & Taxes,
 * expenses, incomes, custom accounts), units, stock groups and stock items.
 * Vouchers: every posted voucher in the period, built from its ledger postings
 * (postings.ts), so each voucher balances exactly as it does in Hisaab.
 * Tally amounts are rupees with 2 decimals; debits are negative.
 */
import type { CustomAccount, GroupName } from "./accounts";
import { acc, describeAccount } from "./accounts";
import { isPosted } from "./bills";
import { openingPostings, type OpeningAccount } from "./generalLedger";
import { calcInvoice } from "./invoice";
import { voucherPostings, type Posting } from "./postings";
import { stockValue } from "./stock";
import { stateName } from "../states";
import type {
  Firm,
  ISODate,
  Item,
  Ledger,
  Paise,
  Party,
  UnitDef,
  Voucher,
} from "../types";

export type TallyExportPart = "masters" | "vouchers" | "both";

export interface TallyBooks {
  firm: Firm;
  parties: Party[];
  items: Item[];
  ledgers: Ledger[];
  vouchers: Voucher[];
  accounts?: CustomAccount[];
  openingAccounts: OpeningAccount[];
  units?: UnitDef[];
}

export interface TallyExport {
  fileName: string;
  xml: string;
  masters: number;
  vouchers: number;
  warnings: string[];
}

const VOUCHER_TYPE: Partial<Record<Voucher["type"], string>> = {
  sale: "Sales",
  purchase: "Purchase",
  receipt: "Receipt",
  payment: "Payment",
  expense: "Payment",
  contra: "Contra",
  journal: "Journal",
  "credit-note": "Credit Note",
  "debit-note": "Debit Note",
};

/** Tally's own groups use these spellings; the rest of ours match Tally's names. */
const TALLY_GROUP: Partial<Record<GroupName, string>> = {
  "Cash-in-hand": "Cash-in-Hand",
  "Stock-in-hand": "Stock-in-Hand",
};
/** Our groups Tally doesn't have, created under its primary group. */
const NEW_GROUPS: Partial<Record<GroupName, string>> = {
  "Other Current Assets": "Current Assets",
  "Other Current Liabilities": "Current Liabilities",
};

/** Tally's own group and ledger names: a ledger can't take one of these. */
const TALLY_NAMES = [
  "Bank Accounts",
  "Bank OD A/c",
  "Branch / Divisions",
  "Capital Account",
  "Cash-in-Hand",
  "Current Assets",
  "Current Liabilities",
  "Deposits (Asset)",
  "Direct Expenses",
  "Direct Incomes",
  "Duties & Taxes",
  "Fixed Assets",
  "Indirect Expenses",
  "Indirect Incomes",
  "Investments",
  "Loans & Advances (Asset)",
  "Loans (Liability)",
  "Misc. Expenses (ASSET)",
  "Provisions",
  "Purchase Accounts",
  "Reserves & Surplus",
  "Sales Accounts",
  "Secured Loans",
  "Stock-in-Hand",
  "Sundry Creditors",
  "Sundry Debtors",
  "Suspense A/c",
  "Unsecured Loans",
  "Profit & Loss A/c",
  ...Object.keys(NEW_GROUPS),
];

const ITEM_ACCOUNTS = new Set<string>([
  acc.sales,
  acc.purchase,
  acc.salesReturn,
  acc.purchaseReturn,
]);

/** Escapes text for XML and drops control characters XML 1.0 can't hold. */
export function xmlText(value: string | number): string {
  return (
    String(value)
      // eslint-disable-next-line no-control-regex -- XML 1.0 forbids these characters
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;")
  );
}

/** Paise as Tally rupees, e.g. -123456 → "-1234.56". */
export function tallyAmount(paise: Paise): string {
  const abs = Math.abs(Math.round(paise));
  const rupees = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  return paise < 0 && abs ? `-${rupees}` : rupees;
}

const tallyDate = (date: ISODate) => date.replace(/-/g, "");
const qtyText = (qty: number) => String(Math.round(qty * 1000) / 1000);
const yesNo = (value: boolean) => (value ? "Yes" : "No");

/** One element; empty values are left out. */
const el = (tag: string, value: string | number | undefined) =>
  value === undefined || value === ""
    ? ""
    : `<${tag}>${xmlText(value)}</${tag}>`;

/** Tally's sign: credit positive, debit negative. */
const signed = (p: Posting) => p.credit - p.debit;

/** The party bill a voucher creates or settles: our number, or the supplier's. */
const billRef = (v: Voucher) =>
  (v.type === "purchase" && v.supplierInvoiceNo) || v.number;

/** Tally's names for the GST heads (its stock item payload, TallyPrime). */
const DUTY_HEAD = { cgst: "CGST", sgst: "SGST/UTGST", igst: "IGST" } as const;

/** HSN and GST rate of a stock item, for TallyPrime and (HSNCODE) Tally.ERP 9. */
function itemGst(item: Item, from: string) {
  const rate = (head: string, percent: number) =>
    `<RATEDETAILS.LIST>${el("GSTRATEDUTYHEAD", head)}<GSTRATEVALUATIONTYPE>Based on Value</GSTRATEVALUATIONTYPE>${el("GSTRATE", percent)}</RATEDETAILS.LIST>`;
  const taxability = {
    taxable: "Taxable",
    nil: "Nil Rated",
    exempt: "Exempt",
    nongst: "",
  };
  const source = el("APPLICABLEFROM", from);
  return (
    `<GSTDETAILS.LIST>${source}<SRCOFGSTDETAILS>Specify Details Here</SRCOFGSTDETAILS>${el("HSNCODE", item.hsn)}${el("TAXABILITY", taxability[item.taxType])}${el("ISNONGSTGOODS", yesNo(item.taxType === "nongst"))}` +
    // Tally writes "Any" after a U+0004 marker, which XML 1.0 can't hold.
    (item.taxType === "taxable"
      ? `<STATEWISEDETAILS.LIST><STATENAME>Any</STATENAME>${rate(DUTY_HEAD.cgst, item.gstRate / 2)}${rate(DUTY_HEAD.sgst, item.gstRate / 2)}${rate(DUTY_HEAD.igst, item.gstRate)}</STATEWISEDETAILS.LIST>`
      : "") +
    `</GSTDETAILS.LIST>` +
    (item.hsn
      ? `<HSNDETAILS.LIST>${source}<SRCOFHSNDETAILS>Specify Details Here</SRCOFHSNDETAILS>${el("HSNCODE", item.hsn)}</HSNDETAILS.LIST>`
      : "")
  );
}

export class TallyExportError extends Error {}

export function tallyXml(
  books: TallyBooks,
  input: { from: ISODate; to: ISODate; part: TallyExportPart },
): TallyExport {
  if (input.from > input.to)
    throw new TallyExportError("The period ends before it starts.");
  const warnings: string[] = [];
  const posted = books.vouchers.filter(
    (v) => isPosted(v) && VOUCHER_TYPE[v.type],
  );
  const partyName = new Map(books.parties.map((p) => [p.id, p.name]));
  const ledgerName = new Map(books.ledgers.map((l) => [l.id, l.name]));
  const postingsOf = (v: Voucher) =>
    voucherPostings(v, {
      party: v.partyId ? partyName.get(v.partyId) : undefined,
      ledger: v.ledgerId ? ledgerName.get(v.ledgerId) : undefined,
      toLedger: v.toLedgerId ? ledgerName.get(v.toLedgerId) : undefined,
    }).filter((p) => p.debit || p.credit);

  // -- Ledger names: one per account key, unique (Tally compares names without case).
  const ctx = {
    parties: books.parties,
    ledgers: books.ledgers,
    accounts: books.accounts,
  };
  const ledgers = new Map<string, { name: string; group: GroupName }>();
  const taken = new Set(TALLY_NAMES.map((n) => n.toLowerCase()));
  const addLedger = (key: string, fallback: string) => {
    if (ledgers.has(key)) return;
    let info: { name: string; group: GroupName };
    if (key === acc.party(""))
      info = { name: "Walk-in Customers", group: "Sundry Debtors" };
    else
      try {
        info = describeAccount(key, ctx);
      } catch {
        info = { name: fallback, group: "Indirect Expenses" };
        warnings.push(
          `"${fallback}" isn't in the books' accounts; exported under Indirect Expenses.`,
        );
      }
    const base = info.name.trim() || fallback;
    let name = base;
    if (taken.has(name.toLowerCase())) name = `${base} A/c`;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    taken.add(name.toLowerCase());
    ledgers.set(key, { name, group: info.group });
  };
  for (const l of books.ledgers) addLedger(acc.ledger(l.id), l.name);
  for (const a of books.accounts ?? []) addLedger(acc.account(a.id), a.name);
  for (const p of books.parties) addLedger(acc.party(p.id), p.name);
  const openings = openingPostings(books).filter(
    (p) => p.account !== acc.stock,
  );
  for (const p of openings) addLedger(p.account, p.ledger);
  const voucherRows = new Map<string, Posting[]>();
  for (const v of posted) {
    const rows = postingsOf(v);
    voucherRows.set(v.id, rows);
    for (const p of rows) addLedger(p.account, p.ledger);
  }
  const nameOf = (key: string) => ledgers.get(key)!.name;
  const itemName = new Map<string, string>();
  const takenItems = new Set<string>();
  for (const i of books.items) {
    let name = i.name.trim() || i.code || "Item";
    for (let n = 2; takenItems.has(name.toLowerCase()); n++)
      name = `${i.name} (${n})`;
    takenItems.add(name.toLowerCase());
    itemName.set(i.id, name);
  }
  const itemById = new Map(books.items.map((i) => [i.id, i]));

  const messages: string[] = [];
  let masters = 0;
  let vouchers = 0;

  // -- Masters
  if (input.part !== "vouchers") {
    const usedGroups = new Set([...ledgers.values()].map((l) => l.group));
    for (const [group, parent] of Object.entries(NEW_GROUPS))
      if (usedGroups.has(group as GroupName)) {
        masters++;
        messages.push(
          `<GROUP NAME="${xmlText(group)}"><NAME.LIST TYPE="String">${el("NAME", group)}</NAME.LIST>${el("PARENT", parent)}<ISSUBLEDGER>No</ISSUBLEDGER><AFFECTSGROSSPROFIT>No</AFFECTSGROSSPROFIT></GROUP>`,
        );
      }

    const opening = new Map<string, Paise>();
    for (const p of openings)
      opening.set(p.account, (opening.get(p.account) ?? 0) + signed(p));
    const partyById = new Map(books.parties.map((p) => [p.id, p]));
    for (const [key, { name, group }] of ledgers) {
      masters++;
      const parts = [
        `<NAME.LIST TYPE="String">${el("NAME", name)}</NAME.LIST>`,
        el("PARENT", TALLY_GROUP[group] ?? group),
      ];
      const party = key.startsWith("party:")
        ? partyById.get(key.slice(6))
        : undefined;
      if (key.startsWith("party:")) {
        parts.push("<ISBILLWISEON>Yes</ISBILLWISEON>");
        if (party) {
          if (party.city)
            parts.push(
              `<ADDRESS.LIST TYPE="String">${el("ADDRESS", party.city)}</ADDRESS.LIST>`,
            );
          parts.push(
            el("LEDSTATENAME", party.stateCode && stateName(party.stateCode)),
            el("COUNTRYOFRESIDENCE", "India"),
            el("LEDGERMOBILE", party.phone),
            el("GSTREGISTRATIONTYPE", party.gstin ? "Regular" : "Unregistered"),
            el("PARTYGSTIN", party.gstin),
            el(
              "BILLCREDITPERIOD",
              party.creditDays ? `${party.creditDays} Days` : undefined,
            ),
          );
        }
      }
      const head = /^(?:output|input):(cgst|sgst|igst)$/.exec(key)?.[1];
      if (head)
        parts.push(
          "<TAXTYPE>GST</TAXTYPE>",
          el("GSTDUTYHEAD", DUTY_HEAD[head as keyof typeof DUTY_HEAD]),
        );
      const amount = opening.get(key);
      if (amount) parts.push(el("OPENINGBALANCE", tallyAmount(amount)));
      messages.push(
        `<LEDGER NAME="${xmlText(name)}">${parts.join("")}</LEDGER>`,
      );
    }

    // Units: whole numbers unless some quantity in that unit has decimals.
    const decimals = new Map<string, boolean>();
    const note = (unit: string, qty: number) =>
      decimals.set(
        unit,
        (decimals.get(unit) ?? false) || !Number.isInteger(qty),
      );
    for (const i of books.items) note(i.unit, i.openingStock);
    for (const v of posted)
      for (const l of v.lines ?? []) {
        const unit = itemById.get(l.itemId)?.unit;
        if (unit) note(unit, l.qty * (l.per?.factor ?? 1));
      }
    for (const [unit, fractional] of decimals) {
      masters++;
      messages.push(
        `<UNIT NAME="${xmlText(unit)}">${el("NAME", unit)}<ISSIMPLEUNIT>Yes</ISSIMPLEUNIT>${el("DECIMALPLACES", fractional ? 3 : 0)}</UNIT>`,
      );
    }
    for (const group of new Set(books.items.map((i) => i.group.trim()))) {
      if (!group) continue;
      masters++;
      messages.push(
        `<STOCKGROUP NAME="${xmlText(group)}"><NAME.LIST TYPE="String">${el("NAME", group)}</NAME.LIST><PARENT/></STOCKGROUP>`,
      );
    }
    for (const i of books.items) {
      masters++;
      const name = itemName.get(i.id)!;
      const value = i.openingStock ? stockValue(i, i.openingStock) : 0;
      messages.push(
        `<STOCKITEM NAME="${xmlText(name)}">` +
          `<NAME.LIST TYPE="String">${el("NAME", name)}</NAME.LIST>` +
          (i.group.trim() ? el("PARENT", i.group.trim()) : "<PARENT/>") +
          el("BASEUNITS", i.unit) +
          el("GSTTYPEOFSUPPLY", i.kind === "service" ? "Services" : "Goods") +
          (i.openingStock
            ? el("OPENINGBALANCE", ` ${qtyText(i.openingStock)} ${i.unit}`) +
              el(
                "OPENINGRATE",
                `${tallyAmount(Math.round(value / i.openingStock))}/${i.unit}`,
              ) +
              el("OPENINGVALUE", tallyAmount(-value))
            : "") +
          itemGst(i, tallyDate(books.firm.fyStart)) +
          `</STOCKITEM>`,
      );
    }
  }

  if (input.part === "both" && posted.some((v) => v.date < input.from))
    warnings.push(
      "Opening balances are as at the start of the books, but the file leaves out vouchers before the From date. For balances to agree, export from the start of the books.",
    );

  // -- Vouchers
  if (input.part !== "masters") {
    const byId = new Map(books.vouchers.map((v) => [v.id, v]));
    const partyEntry = (v: Voucher, p: Posting, list: string) => {
      const amount = signed(p);
      const bills: [string, string, Paise][] = [];
      if (v.type === "sale" || v.type === "purchase")
        bills.push(["New Ref", billRef(v), amount]);
      else if (
        (v.type === "credit-note" || v.type === "debit-note") &&
        v.againstId &&
        byId.get(v.againstId)
      )
        bills.push(["Agst Ref", billRef(byId.get(v.againstId)!), amount]);
      else if (v.type === "receipt" || v.type === "payment") {
        let left = Math.abs(amount);
        const sign = amount < 0 ? -1 : 1;
        for (const a of v.allocations ?? []) {
          const bill = byId.get(a.voucherId);
          if (!bill || a.amount <= 0 || a.amount > left) continue;
          bills.push(["Agst Ref", billRef(bill), sign * a.amount]);
          left -= a.amount;
        }
        if (left) bills.push(["On Account", "", sign * left]);
      }
      if (!bills.length) bills.push(["On Account", "", amount]);
      return (
        `<${list}>${el("LEDGERNAME", nameOf(p.account))}${el("ISDEEMEDPOSITIVE", yesNo(amount < 0))}<ISPARTYLEDGER>Yes</ISPARTYLEDGER>${el("AMOUNT", tallyAmount(amount))}` +
        bills
          .map(
            ([type, ref, value]) =>
              `<BILLALLOCATIONS.LIST>${el("NAME", ref)}${el("BILLTYPE", type)}${el("AMOUNT", tallyAmount(value))}</BILLALLOCATIONS.LIST>`,
          )
          .join("") +
        `</${list}>`
      );
    };
    const ledgerEntry = (p: Posting, list: string) =>
      `<${list}>${el("LEDGERNAME", nameOf(p.account))}${el("ISDEEMEDPOSITIVE", yesNo(signed(p) < 0))}${el("AMOUNT", tallyAmount(signed(p)))}</${list}>`;

    for (const v of posted) {
      if (v.date < input.from || v.date > input.to) continue;
      const rows = voucherRows.get(v.id)!;
      if (!rows.length) continue;
      const total = rows.reduce((s, p) => s + signed(p), 0);
      if (total) {
        warnings.push(`${v.number}: Dr and Cr don't agree; left out.`);
        continue;
      }
      const type = VOUCHER_TYPE[v.type]!;
      const itemsRow = rows.find((p) => ITEM_ACCOUNTS.has(p.account));
      const lines = (v.lines ?? []).filter((l) => l.qty);
      const invoice = !!itemsRow && lines.length > 0;
      const list = invoice ? "LEDGERENTRIES.LIST" : "ALLLEDGERENTRIES.LIST";
      const view = invoice ? "Invoice Voucher View" : "Accounting Voucher View";
      const party = v.partyId
        ? books.parties.find((p) => p.id === v.partyId)
        : undefined;
      const body: string[] = [];

      if (invoice) {
        // The items' ledger amount, shared over the lines by taxable value.
        const totalValue = signed(itemsRow);
        const t = calcInvoice({
          lines,
          charges: [],
          interState: !!v.interState,
        });
        const weights = t.lines.map((l) => Math.max(l.taxable, 0));
        const weight = weights.reduce((s, w) => s + w, 0);
        let given = 0;
        lines.forEach((l, i) => {
          const value =
            i === lines.length - 1
              ? totalValue - given
              : weight
                ? Math.round((totalValue * weights[i]!) / weight)
                : 0;
          given += value;
          const item = itemById.get(l.itemId);
          const unit = item?.unit ?? l.per?.unit ?? "Nos";
          const qty = l.qty * (l.per?.factor ?? 1);
          const qtyField = ` ${qtyText(qty)} ${unit}`;
          const rate = `${tallyAmount(Math.round(Math.abs(value) / qty))}/${unit}`;
          const inward = value < 0;
          body.push(
            `<ALLINVENTORYENTRIES.LIST>${el("STOCKITEMNAME", itemName.get(l.itemId) ?? `Item ${l.itemId}`)}${el("ISDEEMEDPOSITIVE", yesNo(inward))}${el("RATE", rate)}${el("AMOUNT", tallyAmount(value))}${el("ACTUALQTY", qtyField)}${el("BILLEDQTY", qtyField)}` +
              `<BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME>${el("AMOUNT", tallyAmount(value))}${el("ACTUALQTY", qtyField)}${el("BILLEDQTY", qtyField)}</BATCHALLOCATIONS.LIST>` +
              `<ACCOUNTINGALLOCATIONS.LIST>${el("LEDGERNAME", nameOf(itemsRow.account))}${el("ISDEEMEDPOSITIVE", yesNo(inward))}${el("AMOUNT", tallyAmount(value))}</ACCOUNTINGALLOCATIONS.LIST>` +
              `</ALLINVENTORYENTRIES.LIST>`,
          );
        });
      }
      // The party first, as Tally lists it.
      const ordered = [
        ...rows.filter((p) => p.account.startsWith("party:")),
        ...rows.filter(
          (p) =>
            !p.account.startsWith("party:") && !(invoice && p === itemsRow),
        ),
      ];
      for (const p of ordered)
        body.push(
          p.account.startsWith("party:")
            ? partyEntry(v, p, list)
            : ledgerEntry(p, list),
        );

      const partyKey = rows.find((p) => p.account.startsWith("party:"));
      const narration = [v.narration, v.noteReason].filter(Boolean).join(" · ");
      vouchers++;
      messages.push(
        `<VOUCHER REMOTEID="hisaab-${xmlText(v.id)}" VCHTYPE="${type}" ACTION="Create" OBJVIEW="${view}">` +
          el("DATE", tallyDate(v.date)) +
          el("VOUCHERTYPENAME", type) +
          el("VOUCHERNUMBER", v.number) +
          el("REFERENCE", v.supplierInvoiceNo || v.reference) +
          (partyKey ? el("PARTYLEDGERNAME", nameOf(partyKey.account)) : "") +
          (party
            ? el("PARTYGSTIN", party.gstin) +
              el("STATENAME", party.stateCode && stateName(party.stateCode))
            : "") +
          el("NARRATION", narration) +
          el("PERSISTEDVIEW", view) +
          el("ISINVOICE", yesNo(invoice)) +
          body.join("") +
          `</VOUCHER>`,
      );
    }
  }

  const report = input.part === "masters" ? "All Masters" : "Vouchers";
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE>\n<HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>\n<BODY>\n<IMPORTDATA>\n` +
    `<REQUESTDESC>${el("REPORTNAME", report)}<STATICVARIABLES>${el("SVCURRENTCOMPANY", books.firm.name)}</STATICVARIABLES></REQUESTDESC>\n<REQUESTDATA>\n` +
    messages
      .map((m) => `<TALLYMESSAGE xmlns:UDF="TallyUDF">${m}</TALLYMESSAGE>\n`)
      .join("") +
    `</REQUESTDATA>\n</IMPORTDATA>\n</BODY>\n</ENVELOPE>\n`;
  const what =
    input.part === "both"
      ? "books"
      : input.part === "masters"
        ? "masters"
        : "vouchers";
  return {
    fileName: `tally-${what}-${input.from}-to-${input.to}`,
    xml,
    masters,
    vouchers,
    warnings,
  };
}
