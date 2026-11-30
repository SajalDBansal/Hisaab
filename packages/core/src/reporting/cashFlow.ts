/**
 * Cash flow statement, indirect method (doc 37, T52).
 *
 * Starts from the period's net profit, adds back non-cash charges (depreciation
 * and write-offs booked straight against a fixed asset), then turns every
 * other balance-sheet movement into cash: working capital in operating
 * activities, fixed assets in investing, capital and loans in financing.
 * Because each posted entry balances, the three sections always add up to the
 * change in cash and bank; the statement shows that check.
 */
import {
  accountBalances,
  periodProfitAndLoss,
  type AccountBalance,
} from "../accounting/generalLedger";
import {
  describeAccount,
  groupInfo,
  type GroupName,
} from "../accounting/accounts";
import { isPosted } from "../accounting/bills";
import { voucherPostings } from "../accounting/postings";
import { addDays } from "../dates";
import type { Paise } from "../types";
import { moneyColumn, reportRow, textColumn } from "./helpers";
import type {
  ReportBooks,
  ReportRequest,
  ReportRow,
  ReportSection,
} from "./types";

const CASH_GROUPS: GroupName[] = ["Cash-in-hand", "Bank Accounts"];
const isProfitAndLoss = (group: GroupName) => {
  const nature = groupInfo(group).nature;
  return nature === "income" || nature === "expense";
};

export interface CashFlow {
  netProfit: Paise;
  nonCash: Paise;
  operating: { label: string; amount: Paise }[];
  operatingTotal: Paise;
  investing: { label: string; amount: Paise }[];
  investingTotal: Paise;
  financing: { label: string; amount: Paise }[];
  financingTotal: Paise;
  netChange: Paise;
  openingCash: Paise;
  closingCash: Paise;
  cashAccounts: { name: string; opening: Paise; closing: Paise }[];
}

/** The indirect-method figures for a period; `netChange` equals closing − opening cash. */
export function cashFlow(
  books: ReportBooks,
  from: string,
  to: string,
): CashFlow {
  const before = addDays(from, -1);
  const opening = new Map(
    accountBalances(books, before).map((a) => [a.key, a.balance]),
  );
  const closing = accountBalances(books, to);
  const change = (a: AccountBalance) => a.balance - (opening.get(a.key) ?? 0);
  const profit = periodProfitAndLoss(books, from, to);

  // Fixed-asset credits in entries with no cash or bank side that hit the P&L
  // (depreciation, write-offs) are non-cash: added back, kept out of investing.
  const ctx = {
    parties: books.parties,
    ledgers: books.ledgers,
    accounts: books.accounts,
  };
  const nonCashByAsset = new Map<string, Paise>();
  for (const v of books.vouchers) {
    if (!isPosted(v) || v.date < from || v.date > to) continue;
    const postings = voucherPostings(v).map((p) => ({
      ...p,
      group: describeAccount(p.account, ctx).group,
    }));
    if (postings.some((p) => CASH_GROUPS.includes(p.group))) continue;
    if (!postings.some((p) => isProfitAndLoss(p.group))) continue;
    for (const p of postings)
      if (p.group === "Fixed Assets")
        nonCashByAsset.set(
          p.account,
          (nonCashByAsset.get(p.account) ?? 0) + p.credit - p.debit,
        );
  }
  const nonCash = [...nonCashByAsset.values()].reduce((s, n) => s + n, 0);

  const groupChange = (...groups: GroupName[]) =>
    closing
      .filter((a) => groups.includes(a.group))
      .reduce((s, a) => s + change(a), 0);
  const stockChange =
    profit.closingStock - profit.openingStock + groupChange("Stock-in-hand");
  const operating = [
    {
      label: "(Increase) / decrease in trade receivables",
      amount: 0 - groupChange("Sundry Debtors"),
    },
    { label: "(Increase) / decrease in inventory", amount: 0 - stockChange },
    {
      label:
        "(Increase) / decrease in loans, advances and other current assets",
      amount:
        0 - groupChange("Loans & Advances (Asset)", "Other Current Assets"),
    },
    {
      label: "Increase / (decrease) in trade payables",
      amount: 0 - groupChange("Sundry Creditors"),
    },
    {
      label: "Increase / (decrease) in GST, TDS, TCS and other duties",
      amount: 0 - groupChange("Duties & Taxes"),
    },
    {
      label:
        "Increase / (decrease) in other current liabilities and provisions",
      amount: 0 - groupChange("Other Current Liabilities", "Provisions"),
    },
  ];
  const operatingTotal =
    profit.netProfit + nonCash + operating.reduce((s, r) => s + r.amount, 0);

  const accountLines = (
    groups: GroupName[],
    label: (name: string, amount: Paise) => string,
  ) =>
    closing
      .filter((a) => groups.includes(a.group))
      .map((a) => {
        const amount = -(change(a) + (nonCashByAsset.get(a.key) ?? 0));
        return { label: label(a.name, amount), amount };
      })
      .filter((r) => r.amount !== 0)
      .sort((a, b) => a.label.localeCompare(b.label));
  const investing = accountLines(["Fixed Assets"], (name, amount) =>
    amount < 0 ? `Purchase of ${name}` : `Sale of ${name}`,
  );
  const financing = [
    ...accountLines(["Capital Account"], (name, amount) =>
      amount < 0 ? `${name}: withdrawn` : `${name}: introduced`,
    ),
    ...accountLines(["Secured Loans", "Unsecured Loans"], (name, amount) =>
      amount < 0 ? `${name}: repaid` : `${name}: borrowed`,
    ),
  ];
  const investingTotal = investing.reduce((s, r) => s + r.amount, 0);
  const financingTotal = financing.reduce((s, r) => s + r.amount, 0);
  const cashAccounts = closing
    .filter((a) => CASH_GROUPS.includes(a.group))
    .map((a) => ({
      name: a.name,
      opening: opening.get(a.key) ?? 0,
      closing: a.balance,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    netProfit: profit.netProfit,
    nonCash,
    operating,
    operatingTotal,
    investing,
    investingTotal,
    financing,
    financingTotal,
    netChange: operatingTotal + investingTotal + financingTotal,
    openingCash: cashAccounts.reduce((s, a) => s + a.opening, 0),
    closingCash: cashAccounts.reduce((s, a) => s + a.closing, 0),
    cashAccounts,
  };
}

const total = (label: string, amount: Paise): ReportRow => ({
  ...reportRow(label, amount),
  total: true,
});

export function cashFlowSections(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection[] {
  const flow = cashFlow(books, request.from, request.to);
  const columns = [textColumn("Particulars"), moneyColumn("Amount")];
  const lines = (rows: { label: string; amount: Paise }[]) =>
    rows.map((r) => reportRow(r.label, r.amount));
  const difference = flow.closingCash - flow.openingCash - flow.netChange;
  return [
    {
      title: "A. Cash flow from operating activities",
      columns,
      rows: [
        reportRow("Net profit / (loss) for the period", flow.netProfit),
        reportRow("Add: depreciation and other non-cash charges", flow.nonCash),
        total(
          "Operating profit before working capital changes",
          flow.netProfit + flow.nonCash,
        ),
        ...lines(flow.operating),
        total("Net cash from operating activities (A)", flow.operatingTotal),
      ],
    },
    {
      title: "B. Cash flow from investing activities",
      columns,
      rows: [
        ...lines(flow.investing),
        total("Net cash from investing activities (B)", flow.investingTotal),
      ],
    },
    {
      title: "C. Cash flow from financing activities",
      columns,
      rows: [
        ...lines(flow.financing),
        total("Net cash from financing activities (C)", flow.financingTotal),
      ],
    },
    {
      title: "Net change in cash and bank",
      columns,
      rows: [
        reportRow(
          "Net increase / (decrease) in cash and bank (A + B + C)",
          flow.netChange,
        ),
        reportRow("Cash and bank at the start of the period", flow.openingCash),
        total("Cash and bank at the end of the period", flow.closingCash),
        ...(difference
          ? [reportRow("Difference (check the books)", difference)]
          : []),
      ],
    },
    {
      title: "Cash and bank accounts",
      columns: [
        textColumn("Account"),
        moneyColumn("Opening"),
        moneyColumn("Closing"),
        moneyColumn("Change"),
      ],
      rows: flow.cashAccounts.map((a) =>
        reportRow(a.name, a.opening, a.closing, a.closing - a.opening),
      ),
    },
  ];
}
