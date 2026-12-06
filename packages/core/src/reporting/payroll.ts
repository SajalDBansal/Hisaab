/** Payroll register and salary payable / paid summary (doc 37, T48). */
import { monthName, payrollPaid, type PayrollRun } from "../accounting/payroll";
import {
  appendTotals,
  moneyColumn,
  numberColumn,
  reportRow,
  textColumn,
} from "./helpers";
import type { ReportBooks, ReportRequest, ReportSection } from "./types";

/** Posted runs whose salary date falls in the period, oldest month first. */
const postedRuns = (books: ReportBooks, request: ReportRequest) =>
  (books.payrollRuns ?? [])
    .filter(
      (r) =>
        r.status === "posted" && r.date >= request.from && r.date <= request.to,
    )
    .sort((a, b) => a.month.localeCompare(b.month));

/** Month × employee: paid days, each earning head, gross, deductions and net. */
export function payrollRegisterSection(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection {
  const runs = postedRuns(books, request);
  const heads = [
    ...new Set(
      runs.flatMap((r) =>
        r.lines.flatMap((l) => l.paidEarnings.map((e) => e.head)),
      ),
    ),
  ];
  return appendTotals({
    title: "Payroll register",
    columns: [
      textColumn("Month"),
      textColumn("Employee"),
      numberColumn("Days"),
      numberColumn("Paid days"),
      ...heads.map(moneyColumn),
      moneyColumn("Additions"),
      moneyColumn("Gross"),
      moneyColumn("Deductions"),
      moneyColumn("Net pay"),
    ],
    rows: runs.flatMap((r) =>
      r.lines.map((l) =>
        reportRow(
          monthName(r.month),
          l.employeeCode
            ? `${l.employeeName} (${l.employeeCode})`
            : l.employeeName,
          l.daysInMonth,
          l.paidDays,
          ...heads.map(
            (h) => l.paidEarnings.find((e) => e.head === h)?.amount ?? 0,
          ),
          (l.additions ?? []).reduce((s, a) => s + a.amount, 0),
          l.gross,
          l.totalDeductions,
          l.net,
        ),
      ),
    ),
  });
}

/** Per run and employee: net salary, paid up to the end date and still payable. */
export function salaryPayableSection(
  books: ReportBooks,
  request: ReportRequest,
): ReportSection {
  return appendTotals({
    title: "Salary payable and paid",
    columns: [
      textColumn("Month"),
      textColumn("Employee"),
      moneyColumn("Net pay"),
      moneyColumn("Paid"),
      moneyColumn("Payable"),
    ],
    rows: postedRuns(books, request).flatMap((r: PayrollRun) => {
      const paid = payrollPaid({
        payments: r.payments.filter((p) => p.date <= request.to),
      });
      return r.lines.map((l) =>
        reportRow(
          monthName(r.month),
          l.employeeName,
          l.net,
          paid.get(l.employeeId) ?? 0,
          l.net - (paid.get(l.employeeId) ?? 0),
        ),
      );
    }),
  });
}
