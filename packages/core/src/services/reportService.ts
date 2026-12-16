import {
  expenseSummary,
  outstanding,
  stockSummary,
  tradeSummary,
  type ExpenseSummary,
  type Outstanding,
  type StockSummary,
  type TradeSummary,
} from "../accounting/analysis";
import { computeDashboard, type DashboardData } from "../accounting/reports";
import { periodRange, today, type PeriodKey } from "../dates";
import type { ISODate, PartyType, Role, TaxScope } from "../types";
import { buildReport, type ReportRequest } from "../reporting";
import { clone, delay, getDb } from "./client";
import { scopeBooks } from "../accounting/bookScope";
import { roleFlag } from "../roles";
import { can, canSeeCosts } from "../permissions";
import {
  tallyXml,
  type TallyExport,
  type TallyExportPart,
} from "../accounting/tallyXml";

export const reportService = {
  async exportReport(request: ReportRequest) {
    await delay();
    const db = getDb();
    const role =
      db.team.find((m) => m.id === db.currentUserId)?.role ?? "owner";
    return buildReport(
      {
        ...db,
        auditOrigin: roleFlag(role, "viewAudit"),
        costs: canSeeCosts(role),
        // Salaries only for the accounts right (doc 37, T48).
        payrollRuns: can(role, "accounts") ? (db.payrollRuns ?? []) : undefined,
      },
      request,
    );
  },

  /** Everything the Home screen shows. Real API: http.get<DashboardData>("/reports/dashboard") */
  async dashboard(
    tax: TaxScope = "all",
    /** False for roles that may not see costs (the phone's offline copy). */
    options: { costs?: boolean } = {},
  ): Promise<DashboardData> {
    await delay();
    const { parties, items, ledgers, vouchers, firm } = scopeBooks(
      getDb(),
      tax,
    );
    return clone(
      computeDashboard({
        parties,
        items,
        ledgers,
        vouchers,
        asOf: today(),
        firm,
        costs: options.costs,
      }),
    );
  },

  /** Receivables (customer) or payables (supplier) with ageing. Real API: http.get<Outstanding>(`/reports/outstanding?type=${type}`) */
  async outstanding(
    type: PartyType,
    tax: TaxScope = "all",
  ): Promise<Outstanding> {
    await delay();
    const { parties, vouchers } = scopeBooks(getDb(), tax);
    return clone(outstanding(type, parties, vouchers, today()));
  },

  /** Real API: http.get<TradeSummary>(`/reports/${kind}-summary?period=${period}&tax=${scope}`) */
  async tradeSummary(
    kind: "sale" | "purchase",
    period: PeriodKey,
    scope: TaxScope = "all",
  ): Promise<TradeSummary> {
    await delay();
    const { vouchers, parties, items } = getDb();
    const { from, to } = periodRange(period);
    return clone(tradeSummary(kind, vouchers, parties, items, from, to, scope));
  },

  /** Real API: http.get<ExpenseSummary>(`/reports/expenses?period=${period}`) */
  async expenses(
    period: PeriodKey,
    tax: TaxScope = "all",
  ): Promise<ExpenseSummary> {
    await delay();
    const { from, to } = periodRange(period);
    const db = scopeBooks(getDb(), tax);
    return clone(expenseSummary(db.vouchers, from, to, db.accounts));
  },

  /** Real API: http.get<StockSummary>(`/reports/stock?tax=${scope}`) */
  async stock(scope: TaxScope = "all"): Promise<StockSummary> {
    await delay();
    const { items, vouchers } = getDb();
    return clone(stockSummary(items, vouchers, scope));
  },

  /**
   * Masters and/or vouchers as Tally XML (doc 37, T66): accounts right and
   * cost rights, since purchase bills and stock values carry costs.
   * Real API: http.get<TallyExport>(`/reports/tally/download?from=…&to=…&part=…`)
   */
  async tallyXml(
    input: { from: ISODate; to: ISODate; part: TallyExportPart },
    role?: Role,
  ): Promise<TallyExport> {
    await delay();
    const db = getDb();
    const who =
      role ?? db.team.find((m) => m.id === db.currentUserId)?.role ?? "owner";
    if (!can(who, "accounts") || !canSeeCosts(who))
      throw new Error("Your role can't export the books to Tally.");
    return tallyXml(db, input);
  },
};
