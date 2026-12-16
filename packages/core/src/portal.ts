/**
 * Customer/vendor portal (doc 37, T15): what one party sees through its link.
 * Built only from that party's own ledger, bills and the firm's public details
 * (name, address, GSTIN, contact); never costs, other parties or staff.
 */
import { openBills, partyBalance, partyBills } from "./accounting/bills";
import { financialYear } from "./dates";
import { buildReport } from "./reporting/buildReport";
import type { ReportBooks } from "./reporting/types";
import { partyStatementOf, statementBalanceText } from "./print/statementHtml";
import { qrSvg, upiPayLink } from "./print/upi";
import type {
  ISODate,
  InvoiceSettings,
  Paise,
  Party,
  VoucherType,
} from "./types";

/** Link lifetimes the app offers, in days; 30 is the default. */
export const PORTAL_LINK_DAYS = [7, 30, 90] as const;
export const DEFAULT_PORTAL_LINK_DAYS = 30;

/** Entries a party may open from its portal: its own bills, returns and payments. */
export const PORTAL_ENTRY_TYPES: VoucherType[] = [
  "sale",
  "purchase",
  "credit-note",
  "debit-note",
  "receipt",
  "payment",
];

/** Keep only the network part of an address for the view log: 1.2.3.4 -> 1.2.3.0, IPv6 -> first 48 bits. */
export function truncateIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const v4 = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/i.exec(ip);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0`;
  if (ip.includes(":")) {
    const [head = ""] = ip.split("::");
    const parts = head.split(":").filter(Boolean).slice(0, 3);
    return `${parts.join(":")}::`;
  }
  return null;
}

/**
 * The statement period: what the party asked for, else this financial year to
 * date; never before the books begin or after today.
 */
export function portalPeriod(
  fyStart: ISODate,
  asOf: ISODate,
  from?: ISODate,
  to?: ISODate,
): { from: ISODate; to: ISODate } {
  const end = to && to < asOf ? to : asOf;
  let start = from ?? financialYear(asOf).start;
  if (start < fyStart) start = fyStart;
  if (start > end) start = end;
  return { from: start, to: end };
}

export interface PortalBill {
  /** Entry id to open the bill; null for the opening balance. */
  id: string | null;
  number: string;
  date: ISODate;
  dueDate: ISODate;
  amount: Paise;
  pending: Paise;
  overdueDays: number;
}

export interface PortalData {
  firm: {
    name: string;
    address: string;
    gstin: string;
    phone: string;
    email: string;
  };
  party: { name: string; type: Party["type"]; gstin: string; city: string };
  period: { from: ISODate; to: ISODate };
  statement: ReturnType<typeof partyStatementOf> & { balanceText: string };
  openBills: PortalBill[];
  /** What the party owes the firm today (customers); 0 when nothing is due. */
  due: Paise;
  /** UPI deep link and QR for `due`, when the firm has the UPI QR set up. */
  upi: { link: string; qrSvg: string } | null;
}

export function portalData(input: {
  books: ReportBooks & { invoiceSettings: InvoiceSettings };
  partyId: string;
  asOf: ISODate;
  from?: ISODate;
  to?: ISODate;
}): PortalData {
  const { books, asOf } = input;
  const party = books.parties.find((p) => p.id === input.partyId);
  if (!party) throw new Error("Party not found");
  const period = portalPeriod(books.firm.fyStart, asOf, input.from, input.to);
  const doc = buildReport(
    { ...books, costs: false },
    {
      report: "general-ledger",
      tax: "all",
      ...period,
      accountKey: `party:${party.id}`,
      includeNarration: false,
      includeZeroBalances: true,
    },
  );
  const statement = partyStatementOf(doc);
  const bills = openBills(partyBills(party, books.vouchers, asOf)).map((b) => ({
    id: books.vouchers.some((v) => v.id === b.id) ? b.id : null,
    number: b.number,
    date: b.date,
    dueDate: b.dueDate,
    amount: b.amount,
    pending: b.pending,
    overdueDays: b.overdueDays,
  }));
  const due =
    party.type === "customer"
      ? Math.max(partyBalance(party, books.vouchers, asOf), 0)
      : 0;
  const upiSettings = books.invoiceSettings.upiQr;
  const link =
    due > 0 && upiSettings?.upiId
      ? upiPayLink(upiSettings, due, `${party.name} ${asOf}`.slice(0, 50))
      : null;
  const f = books.firm;
  return {
    firm: {
      name: f.name,
      address: [f.address, f.city].filter(Boolean).join(", "),
      gstin: f.gstin ?? "",
      phone: f.phone ?? "",
      email: f.email ?? "",
    },
    party: {
      name: party.name,
      type: party.type,
      gstin: party.gstin ?? "",
      city: party.city,
    },
    period,
    statement: {
      ...statement,
      balanceText: statementBalanceText(party, statement.closing),
    },
    openBills: bills,
    due,
    upi: link ? { link, qrSvg: qrSvg(link, 180) } : null,
  };
}

/** When a link made today for `days` stops working. */
export const portalExpiry = (now: Date, days: number) =>
  new Date(now.getTime() + days * 86_400_000);
