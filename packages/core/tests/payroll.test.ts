import { describe, expect, test } from "bun:test";
import { blankBooks } from "../src/mock/seed";
import { cancelBlocker, cancelVoucher, createJournal } from "../src/mock/db";
import {
  cleanEmployee,
  defaultPayrollLines,
  employedDays,
  payrollCancelBlocker,
  payrollJournalLines,
  payrollPaymentLines,
  preparePayrollPayment,
  preparePayrollRun,
  prorate,
  type Employee,
  type PayrollRun,
} from "../src/accounting/payroll";
import { buildReport } from "../src/reporting";
import { payslipHtml } from "../src/print/payslip";

const asha: Employee = {
  id: "e1",
  version: 1,
  name: "Asha",
  code: "E1",
  joiningDate: "2025-01-01",
  active: true,
  earnings: [
    { head: "Basic", amount: 2000000 },
    { head: "HRA", amount: 800000 },
  ],
  deductions: [{ head: "TDS on salary", amount: 150000, account: "tds:192" }],
};
// Joined on 16 Nov: 15 of 30 days.
const ravi: Employee = {
  id: "e2",
  version: 1,
  name: "Ravi",
  joiningDate: "2026-11-16",
  active: true,
  earnings: [{ head: "Basic", amount: 1000001 }],
  deductions: [],
};

function books() {
  return blankBooks(
    {
      id: "f",
      name: "F",
      city: "Mathura",
      stateCode: "09",
      gstRegistration: "regular",
      gstin: "09AAAAA0000A1Z0",
    },
    "2026-04-01",
  );
}

function postedRun(): PayrollRun {
  const lines = defaultPayrollLines([asha, ravi], "2026-11");
  lines[0].additions = [{ head: "Bonus", amount: 50000 }];
  lines[0].deductions.push({ head: "Advance recovery", amount: 100000 });
  return {
    id: "r1",
    version: 1,
    status: "posted",
    payments: [],
    ...preparePayrollRun(
      { month: "2026-11", date: "2026-11-30", lines },
      [asha, ravi],
      [],
    ),
  };
}

describe("payroll (doc 37, T48)", () => {
  test("employee master is checked and tidied", () => {
    expect(() =>
      cleanEmployee({ ...asha, code: "e1" }, [asha], "other"),
    ).toThrow("code e1");
    expect(() => cleanEmployee({ ...asha, pan: "bad" }, [])).toThrow("PAN");
    expect(() =>
      cleanEmployee({ ...asha, leavingDate: "2024-01-01" }, []),
    ).toThrow("before the joining");
    expect(cleanEmployee({ ...asha, pan: "abcde1234f" }, []).pan).toBe(
      "ABCDE1234F",
    );
  });

  test("partial months prorate each head by calendar days, half-up to paise", () => {
    expect(employedDays(ravi, "2026-11")).toBe(15);
    expect(employedDays(ravi, "2026-10")).toBe(0);
    expect(
      employedDays({ ...asha, leavingDate: "2026-02-10" }, "2026-02"),
    ).toBe(10);
    expect(prorate(1000001, 15, 30)).toBe(500001); // 500000.5 rounds up
    expect(prorate(2000000, 29.5, 30)).toBe(1966667);
    const lines = defaultPayrollLines([asha, ravi], "2026-11");
    expect(lines.map((l) => l.paidDays)).toEqual([30, 15]);
    expect(() =>
      preparePayrollRun(
        {
          month: "2026-11",
          date: "2026-11-30",
          lines: [{ ...lines[1], paidDays: 16 }],
        },
        [asha, ravi],
        [],
      ),
    ).toThrow("0 to 15");
  });

  test("one live run per month; the journal balances", () => {
    const run = postedRun();
    expect(run.lines[0].gross).toBe(2850000);
    expect(run.lines[0].net).toBe(2600000);
    expect(run.lines[1].net).toBe(500001);
    expect(() =>
      preparePayrollRun(run, [asha, ravi], [{ ...run, id: "other" }]),
    ).toThrow("already has a payroll run");
    const db = books();
    const lines = payrollJournalLines(run, db);
    const total = (k: "debit" | "credit") =>
      lines.reduce((s, l) => s + l[k], 0);
    expect(total("debit")).toBe(run.gross);
    expect(total("credit")).toBe(run.gross);
    expect(lines.find((l) => l.account === "tds:192")?.credit).toBe(150000);
    expect(
      lines.find((l) => l.account === "provision:Advance recovery")?.credit,
    ).toBe(100000);
    expect(() =>
      payrollJournalLines(
        {
          ...run,
          lines: [
            {
              ...run.lines[0],
              deductions: [{ head: "X", amount: 1, account: "account:none" }],
            },
          ],
        },
        db,
      ),
    ).toThrow("not found");
  });

  test("payments up to what each employee is owed; cancel order", () => {
    const run = postedRun();
    expect(() =>
      preparePayrollPayment(run, {
        date: "2026-12-01",
        ledgerId: "cash",
        lines: [{ employeeId: "e2", amount: 500002 }],
      }),
    ).toThrow("owed only");
    expect(() =>
      preparePayrollPayment(run, {
        date: "2026-11-01",
        ledgerId: "cash",
        lines: [{ employeeId: "e2", amount: 1 }],
      }),
    ).toThrow("on or after");
    const payment = preparePayrollPayment(run, {
      date: "2026-12-01",
      ledgerId: "cash",
      lines: [
        { employeeId: "e1", amount: 2600000 },
        { employeeId: "e2", amount: 0 },
      ],
    });
    expect(payment.amount).toBe(2600000);
    expect(payment.lines).toHaveLength(1);
    run.payments.push({
      id: "p1",
      date: "2026-12-01",
      ledgerId: "cash",
      journalId: "j2",
      status: "posted",
      ...payment,
    });
    expect(payrollCancelBlocker(run)).toContain("payments");
    expect(() =>
      preparePayrollPayment(run, {
        date: "2026-12-01",
        ledgerId: "cash",
        lines: [{ employeeId: "e1", amount: 1 }],
      }),
    ).toThrow("owed only");
  });

  test("payroll journals are cancelled only from the run", () => {
    const db = books();
    const run = postedRun();
    const journal = createJournal(db, {
      date: run.date,
      lines: payrollJournalLines(run, db),
    });
    run.journalId = journal.id;
    db.payrollRuns = [run];
    expect(cancelBlocker(db, journal)).toContain("Payroll");
    run.status = "cancelled";
    cancelVoucher(db, journal.id, "wrong month", "2026-12-01T00:00:00Z");
    expect(journal.status).toBe("cancelled");
    const pay = createJournal(db, {
      date: "2026-12-01",
      lines: payrollPaymentLines(100, { id: "cash", name: "Cash" }),
    });
    expect(pay.amount).toBe(100);
  });

  test("reports need the accounts right; payslip shows net pay in words", () => {
    const db = books();
    const run = postedRun();
    const request = {
      report: "payroll-register" as const,
      from: "2026-11-01",
      to: "2026-11-30",
      includeNarration: false,
      includeZeroBalances: false,
    };
    expect(() => buildReport({ ...db }, request)).toThrow("Salaries");
    const doc = buildReport({ ...db, payrollRuns: [run] }, request);
    const total = doc.sections[0].rows.at(-1)!.cells;
    expect(total.at(-1)).toBe(run.net);
    const payable = buildReport(
      { ...db, payrollRuns: [run] },
      { ...request, report: "salary-payable" },
    );
    expect(payable.sections[0].rows.at(-1)!.cells.at(-1)).toBe(run.net);
    const html = payslipHtml({ firm: db.firm, run, line: run.lines[1] });
    expect(html).toContain("Rupees Five Thousand and One Paise Only");
    expect(html).toContain("15");
  });
});
