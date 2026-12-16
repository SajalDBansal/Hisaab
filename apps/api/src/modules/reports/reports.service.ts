import {
  can,
  PAYROLL_REPORTS,
  canSeeCosts,
  computeDashboard,
  buildReport,
  ReportInputError,
  type ReportRequest,
  expenseSummary,
  finalAccounts,
  outstanding,
  periodRange,
  stockSummary,
  today,
  tradeSummary,
  trialBalance,
  scopeBooks,
  financialYear,
  type ISODate,
  type PartyType,
  type PeriodKey,
  type Role,
  type TaxScope,
  roleFlag,
  tallyXml,
  TallyExportError,
  type TallyExportPart,
} from "@repo/core";
import type { Db } from "@repo/backend/db/client";
import { loadReportSnapshot } from "@repo/backend/modules/reports/books";
import { AppError } from "@repo/backend/lib/app-error";
import { loadPayrollRuns } from "../payroll/payroll.repo";

const books = async (db: Db, firmId: string, tax: TaxScope = "all") =>
  scopeBooks(
    await loadReportSnapshot(db, firmId, { includeDeleted: true }),
    tax,
  );

export const reportsService = {
  /** Masters and/or vouchers as Tally XML (doc 37, T66). */
  async tallyXml(
    db: Db,
    firmId: string,
    input: { from: ISODate; to: ISODate; part: TallyExportPart },
    role: Role,
  ) {
    // Purchase bills and stock values carry costs (doc 37, T50).
    if (!canSeeCosts(role))
      throw new AppError(
        "FORBIDDEN",
        "Your role can't see purchase costs, so it can't export the books to Tally.",
        403,
      );
    const b = await loadReportSnapshot(db, firmId, { includeDeleted: true });
    try {
      return tallyXml(b, input);
    } catch (error) {
      if (error instanceof TallyExportError)
        throw new AppError("INVALID_REPORT", error.message);
      throw error;
    }
  },

  /** A repeatable-read snapshot keeps all exported totals consistent during concurrent edits. */
  async exportReport(
    db: Db,
    firmId: string,
    request: ReportRequest,
    role: Role,
  ) {
    const audit = request.report === "audit-trail";
    const b = await loadReportSnapshot(db, firmId, {
      includeDeleted: true,
      ...(audit ? { audit: { from: request.from, to: request.to } } : {}),
    });
    // IP address and device only for roles with the audit right (doc 37, T55/T57).
    const auditOrigin = roleFlag(role, "viewAudit");
    // Stock values only for roles that may see costs (doc 37, T50).
    const costs = canSeeCosts(role);
    // Salaries only for the accounts right (doc 37, T48).
    const payrollRuns =
      PAYROLL_REPORTS.includes(request.report) && can(role, "accounts")
        ? await loadPayrollRuns(db, firmId)
        : undefined;
    try {
      return buildReport(
        audit
          ? {
              ...b,
              costs,
              auditOrigin,
              auditLog: b.auditLog.map((e) =>
                auditOrigin
                  ? e
                  : { ...e, ipAddress: undefined, device: undefined },
              ),
            }
          : { ...b, costs, payrollRuns },
        request,
      );
    } catch (error) {
      if (error instanceof ReportInputError)
        throw new AppError("INVALID_REPORT", error.message);
      throw error;
    }
  },

  /**
   * Everything the Home screen needs, calculated from the firm's live books in
   * one read. Stock value is left at 0 for roles that may not see costs.
   */
  async dashboard(db: Db, firmId: string, tax: TaxScope = "all", role?: Role) {
    const b = await books(db, firmId, tax);
    return computeDashboard({
      parties: b.parties,
      items: b.items,
      ledgers: b.ledgers,
      vouchers: b.vouchers,
      asOf: today(),
      firm: b.firm,
      costs: role === undefined || canSeeCosts(role),
    });
  },

  /** Customer receivables or supplier payables with ageing buckets. */
  async outstanding(
    db: Db,
    firmId: string,
    type: PartyType,
    tax: TaxScope = "all",
  ) {
    const b = await books(db, firmId, tax);
    return outstanding(type, b.parties, b.vouchers, today());
  },

  /** Sales or purchases for one standard period and GST scope. */
  async tradeSummary(
    db: Db,
    firmId: string,
    kind: "sale" | "purchase",
    period: PeriodKey,
    scope: TaxScope,
  ) {
    const b = await books(db, firmId);
    const { from, to } = periodRange(period);
    return tradeSummary(kind, b.vouchers, b.parties, b.items, from, to, scope);
  },

  /** Expense accounts in the period, matching the P&L view. */
  async expenses(
    db: Db,
    firmId: string,
    period: PeriodKey,
    tax: TaxScope = "all",
  ) {
    const b = await books(db, firmId, tax);
    const { from, to } = periodRange(period);
    return expenseSummary(b.vouchers, from, to, b.accounts);
  },

  /** Closing stock grouped by item group. */
  async stock(db: Db, firmId: string, scope: TaxScope) {
    const b = await books(db, firmId);
    return stockSummary(b.items, b.vouchers, scope);
  },

  /** Closing balances in trial balance format. */
  async trialBalance(
    db: Db,
    firmId: string,
    asOf?: ISODate,
    tax: TaxScope = "all",
  ) {
    return trialBalance(await books(db, firmId, tax), asOf);
  },

  /** Profit and loss plus balance sheet. */
  async finalAccounts(
    db: Db,
    firmId: string,
    asOf = today(),
    tax: TaxScope = "all",
    from = financialYear(asOf).start,
  ) {
    return finalAccounts(await books(db, firmId, tax), asOf, from);
  },
};
