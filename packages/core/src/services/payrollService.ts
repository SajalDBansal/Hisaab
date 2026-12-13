import {
  cleanEmployee,
  payrollCancelBlocker,
  payrollJournalLines,
  payrollNarration,
  payrollPaymentLines,
  payrollPaymentNarration,
  preparePayrollPayment,
  preparePayrollRun,
  type Employee,
  type EmployeeInput,
  type PayrollPaymentInput,
  type PayrollRun,
  type PayrollRunInput,
} from "../accounting/payroll";
import { newId } from "../books/base";
import { cancelVoucher } from "../books/corrections";
import { createJournal } from "../books/moneyEntries";
import { FeatureOffError, featureOn } from "../features";
import { can } from "../permissions";
import { clone, delay, getDb } from "./client";

function guard() {
  const db = getDb();
  if (!featureOn(db.firmFeatures?.features, "payroll"))
    throw new FeatureOffError("payroll");
  const role = db.team.find((m) => m.id === db.currentUserId)?.role ?? "owner";
  if (!can(role, "accounts"))
    throw new Error("Payroll needs the journals and final accounts right.");
  db.employees ??= [];
  db.payrollRuns ??= [];
  return { db, employees: db.employees, runs: db.payrollRuns };
}

function findRun(runs: PayrollRun[], id: string, version?: number) {
  const run = runs.find((r) => r.id === id);
  if (!run) throw new Error("Payroll run not found.");
  if (version !== undefined && run.version !== version)
    throw new Error("Someone else changed this run. Reload and try again.");
  return run;
}

const now = () => new Date().toISOString();

/** In-app demo of payroll (doc 37, T48); the API applies the same rules. */
export const payrollService = {
  /** Real API: GET /payroll/employees */
  async employees(): Promise<Employee[]> {
    await delay();
    return clone(guard().employees);
  },

  /** Real API: POST /payroll/employees, or PUT …/:id with If-Match. */
  async saveEmployee(input: EmployeeInput, id?: string, version?: number) {
    await delay();
    const { employees } = guard();
    const clean = cleanEmployee(input, employees, id);
    if (id) {
      const index = employees.findIndex((e) => e.id === id);
      if (index < 0) throw new Error("Employee not found.");
      if (version !== undefined && employees[index].version !== version)
        throw new Error("Someone else changed this employee. Reload.");
      employees[index] = {
        id,
        ...clean,
        version: employees[index].version + 1,
      };
      return clone(employees[index]);
    }
    const row: Employee = { id: newId("emp"), ...clean, version: 1 };
    employees.push(row);
    return clone(row);
  },

  /** Real API: GET /payroll/runs (newest month first). */
  async runs(): Promise<PayrollRun[]> {
    await delay();
    return clone(
      [...guard().runs].sort((a, b) => b.month.localeCompare(a.month)),
    );
  },

  /** A draft run. Real API: POST /payroll/runs, or PUT …/:id with If-Match. */
  async saveRun(input: PayrollRunInput, id?: string, version?: number) {
    await delay();
    const { employees, runs } = guard();
    const prepared = preparePayrollRun(input, employees, runs, id);
    if (id) {
      const run = findRun(runs, id, version);
      if (run.status !== "draft")
        throw new Error("A posted run can't be changed; cancel it instead.");
      Object.assign(run, prepared, { version: run.version + 1 });
      return clone(run);
    }
    const run: PayrollRun = {
      id: newId("pr"),
      ...prepared,
      status: "draft",
      payments: [],
      version: 1,
    };
    runs.push(run);
    return clone(run);
  },

  /** Post the salary journal. Real API: POST /payroll/runs/:id/post */
  async post(id: string, version: number) {
    await delay();
    const { db, employees, runs } = guard();
    const run = findRun(runs, id, version);
    if (run.status !== "draft") throw new Error("Only a draft can be posted.");
    // Re-check against today's masters and runs before posting.
    preparePayrollRun(run, employees, runs, id);
    const journal = createJournal(db, {
      date: run.date,
      lines: payrollJournalLines(run, db),
      narration: payrollNarration(run.month),
    });
    Object.assign(run, {
      status: "posted",
      journalId: journal.id,
      version: run.version + 1,
    });
    return clone(run);
  },

  /** Draft: discard. Posted: cancel its journal. Real API: POST /payroll/runs/:id/cancel */
  async cancel(id: string, version: number, reason: string) {
    await delay();
    const { db, runs } = guard();
    const run = findRun(runs, id, version);
    const blocked = payrollCancelBlocker(run);
    if (blocked) throw new Error(blocked);
    if (!reason.trim()) throw new Error("Give a reason for cancelling.");
    const posted = run.status === "posted";
    Object.assign(run, {
      status: "cancelled",
      cancelReason: reason.trim(),
      version: run.version + 1,
    });
    if (posted && run.journalId)
      cancelVoucher(db, run.journalId, reason, now());
    return clone(run);
  },

  /** Pay salaries. Real API: POST /payroll/runs/:id/payments */
  async pay(id: string, version: number, input: PayrollPaymentInput) {
    await delay();
    const { db, runs } = guard();
    const run = findRun(runs, id, version);
    const ledger = db.ledgers.find((l) => l.id === input.ledgerId);
    if (!ledger) throw new Error("Choose a cash or bank account.");
    const { lines, amount } = preparePayrollPayment(run, input);
    const journal = createJournal(db, {
      date: input.date,
      lines: payrollPaymentLines(amount, ledger),
      narration: payrollPaymentNarration(run.month, lines.length),
    });
    run.payments.push({
      id: newId("pp"),
      date: input.date,
      ledgerId: ledger.id,
      journalId: journal.id,
      lines,
      amount,
      status: "posted",
    });
    run.version += 1;
    return clone(run);
  },

  /** Real API: POST /payroll/runs/:id/payments/:paymentId/cancel */
  async cancelPayment(
    id: string,
    paymentId: string,
    version: number,
    reason: string,
  ) {
    await delay();
    const { db, runs } = guard();
    const run = findRun(runs, id, version);
    const payment = run.payments.find((p) => p.id === paymentId);
    if (!payment || payment.status !== "posted")
      throw new Error("This payment is not live.");
    if (!reason.trim()) throw new Error("Give a reason for cancelling.");
    Object.assign(payment, {
      status: "cancelled",
      cancelReason: reason.trim(),
    });
    run.version += 1;
    cancelVoucher(db, payment.journalId, reason, now());
    return clone(run);
  },
};
