/**
 * Statement of account for a customer or supplier (doc 37, T46/T16): the
 * party's ledger for a period (the general ledger report filtered to the
 * party, so figures match the books) printed as a letter with the opening
 * balance, every entry with a running balance, and the closing balance.
 */
import { formatDate } from "../dates";
import { formatAmount, formatINR } from "../money";
import { stateName } from "../states";
import type { Firm, Party } from "../types";
import type { ReportDocument } from "../reporting/types";

export interface StatementInput {
  /** The general ledger report for `party:<id>` over the period. */
  doc: ReportDocument;
  firm: Firm;
  party: Party;
  from: string;
  to: string;
}

export interface PartyStatement {
  opening: number;
  closing: number;
  totalDebit: number;
  totalCredit: number;
  rows: {
    date: string;
    number: string;
    type: string;
    particulars: string;
    debit: number;
    credit: number;
    balance: number;
  }[];
}

/** Read the party's rows out of the general ledger report section. */
export function partyStatementOf(doc: ReportDocument): PartyStatement {
  const section = doc.sections[0];
  const all = section?.rows ?? [];
  const num = (value: unknown) => (typeof value === "number" ? value : 0);
  const opening = num(all[0]?.cells[6]);
  const closingRow = all.find((r) => r.total);
  const rows = all
    .slice(1)
    .filter((r) => !r.total)
    .map((r) => ({
      date: String(r.cells[0]),
      number: String(r.cells[1]),
      type: String(r.cells[2]),
      particulars: String(r.cells[3]),
      debit: num(r.cells[4]),
      credit: num(r.cells[5]),
      balance: num(r.cells[6]),
    }));
  return {
    opening,
    closing: closingRow ? num(closingRow.cells[6]) : opening,
    totalDebit: closingRow ? num(closingRow.cells[4]) : 0,
    totalCredit: closingRow ? num(closingRow.cells[5]) : 0,
    rows,
  };
}

const esc = (s: string | undefined | null) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const drCr = (paise: number) =>
  paise === 0
    ? "0.00"
    : `${formatAmount(Math.abs(paise))} ${paise > 0 ? "Dr" : "Cr"}`;

/** What the closing balance means to the reader of the statement. */
export function statementBalanceText(party: Party, closing: number): string {
  if (closing === 0) return "Nothing is due either way.";
  const amount = formatINR(Math.abs(closing));
  if (party.type === "customer")
    return closing > 0
      ? `Amount due from you: ${amount}`
      : `Advance held for you: ${amount}`;
  return closing < 0
    ? `Amount payable to you: ${amount}`
    : `Advance paid to you: ${amount}`;
}

export function statementHtml(input: StatementInput): string {
  const { firm, party } = input;
  const s = partyStatementOf(input.doc);
  const firmLine = [firm.address, firm.city, stateName(firm.stateCode)]
    .filter(Boolean)
    .join(", ");
  const partyLine = [party.city, stateName(party.stateCode)]
    .filter(Boolean)
    .join(", ");
  const body = s.rows.length
    ? s.rows
        .map(
          (r) =>
            `<tr><td>${esc(r.date)}</td><td>${esc(r.type)}${r.number ? ` <span class="muted">${esc(r.number)}</span>` : ""}<div class="muted small">${esc(r.particulars)}</div></td><td class="n">${r.debit ? esc(formatAmount(r.debit)) : ""}</td><td class="n">${r.credit ? esc(formatAmount(r.credit)) : ""}</td><td class="n">${esc(drCr(r.balance))}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="5" class="muted">No entries in this period.</td></tr>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=800"><title>Statement of account - ${esc(party.name)}</title><style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #17201b; background: white; font: 12px Arial, sans-serif; }
  .top { display: flex; justify-content: space-between; gap: 16px; border-bottom: 2px solid #17201b; padding-bottom: 10px; }
  h1 { font-size: 20px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 0; text-align: right; }
  p { margin: 2px 0; } .muted { color: #526158; } .small { font-size: 10.5px; }
  .parties { display: flex; justify-content: space-between; gap: 16px; margin: 12px 0; }
  .box { border: 1px solid #d9e0db; border-radius: 4px; padding: 8px 10px; flex: 1; }
  .summary { display: flex; gap: 8px; margin: 10px 0 14px; }
  .summary div { flex: 1; background: #f3f6f4; border-radius: 4px; padding: 8px; }
  .summary b { display: block; font-size: 13px; margin-top: 2px; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; } thead { display: table-header-group; }
  tr { break-inside: avoid; } th, td { padding: 6px 5px; border-bottom: 1px solid #d9e0db; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  th { background: #edf2ee; font-weight: 600; } .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .total td { font-weight: 700; background: #f3f6f4; border-top: 1px solid #a6b5aa; }
  .due { margin-top: 12px; font-size: 14px; font-weight: 700; }
  .foot { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 28px; gap: 16px; }
  </style></head><body>
  <div class="top"><div><h1>${esc(firm.name)}</h1>${firmLine ? `<p class="muted">${esc(firmLine)}</p>` : ""}${firm.gstin ? `<p>GSTIN: ${esc(firm.gstin)}</p>` : ""}${firm.phone ? `<p>Phone: ${esc(firm.phone)}</p>` : ""}</div>
  <div><h2>STATEMENT OF ACCOUNT</h2><p class="muted" style="text-align:right">${esc(formatDate(input.from))} to ${esc(formatDate(input.to))}</p></div></div>
  <div class="parties"><div class="box"><p class="muted small">${party.type === "customer" ? "Customer" : "Supplier"}</p><p><b>${esc(party.name)}</b></p>${partyLine ? `<p>${esc(partyLine)}</p>` : ""}${party.gstin ? `<p>GSTIN: ${esc(party.gstin)}</p>` : ""}${party.phone ? `<p>Phone: ${esc(party.phone)}</p>` : ""}</div></div>
  <div class="summary"><div>Opening balance<b>${esc(drCr(s.opening))}</b></div><div>Debits<b>${esc(formatAmount(s.totalDebit))}</b></div><div>Credits<b>${esc(formatAmount(s.totalCredit))}</b></div><div>Closing balance<b>${esc(drCr(s.closing))}</b></div></div>
  <table><thead><tr><th style="width:14%">Date</th><th>Particulars</th><th class="n" style="width:15%">Debit</th><th class="n" style="width:15%">Credit</th><th class="n" style="width:17%">Balance</th></tr></thead>
  <tbody><tr><td>${esc(formatDate(input.from))}</td><td>Opening balance</td><td></td><td></td><td class="n">${esc(drCr(s.opening))}</td></tr>${body}
  <tr class="total"><td></td><td>Closing balance</td><td class="n">${esc(formatAmount(s.totalDebit))}</td><td class="n">${esc(formatAmount(s.totalCredit))}</td><td class="n">${esc(drCr(s.closing))}</td></tr></tbody></table>
  <p class="due">${esc(statementBalanceText(party, s.closing))}</p>
  <div class="foot"><p class="muted small">Amounts in INR. Please check this statement and tell us of any difference within 15 days. E.&amp;O.E.</p><p style="text-align:right">For ${esc(firm.name)}<br><br><br>Authorised signatory</p></div>
  </body></html>`;
}
