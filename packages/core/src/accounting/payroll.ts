/**
 * Basic payroll (doc 37, T48): employees with a fixed monthly salary
 * structure, a monthly run with paid days, one journal per posted run and
 * salary payments against it. No PF/ESI/PT: a deduction is a line the owner
 * types (advance recovery, TDS on salary, …).
 *
 * Rounding: every earning head is prorated on its own as
 * amount × paid days ÷ calendar days in the month, rounded half-up to whole
 * paise; one-off additions and deductions are not prorated.
 *
 * Posting a run: Salary (Indirect Expenses) Dr gross / Salary Payable
 * (Provisions) Cr net / each deduction's account Cr. A payment: Salary Payable
 * Dr / cash or bank Cr. The run keeps who was paid what, so the payable can sit
 * in one account.
 */
import { addDays, daysBetween } from "../dates";
import { mulDivRound } from "../money";
import type { ID, ISODate, JournalLine, Paise } from "../types";
import { acc, describeAccount, type CustomAccount } from "./accounts";

export interface PayHead {
  head: string;
  amount: Paise;
}
/** `account` is where the deduction is owed; missing = a payable named after the head. */
export interface DeductionHead extends PayHead {
  account?: string;
}

export interface EmployeeInput {
  name: string;
  code?: string;
  designation?: string;
  phone?: string;
  pan?: string;
  joiningDate: ISODate;
  leavingDate?: ISODate;
  bankName?: string;
  bankAccount?: string;
  ifsc?: string;
  active: boolean;
  /** Fixed monthly earnings (Basic, HRA, …), prorated by paid days. */
  earnings: PayHead[];
  /** Fixed monthly deductions, not prorated. */
  deductions: DeductionHead[];
}
export interface Employee extends EmployeeInput {
  id: ID;
  version: number;
}

export interface PayrollLineInput {
  employeeId: ID;
  paidDays: number;
  leaveDays?: number;
  /** Full-month amounts for this month (from the structure, can be changed). */
  earnings: PayHead[];
  /** One-off additions this month (bonus, arrears); not prorated. */
  additions?: PayHead[];
  deductions: DeductionHead[];
}
export interface PayrollRunInput {
  month: string;
  /** Posting date of the salary journal; on or after the 1st of the month. */
  date: ISODate;
  note?: string;
  lines: PayrollLineInput[];
}
export interface PayrollLine extends PayrollLineInput {
  employeeName: string;
  employeeCode?: string;
  designation?: string;
  daysInMonth: number;
  /** Earnings after proration, head by head. */
  paidEarnings: PayHead[];
  gross: Paise;
  totalDeductions: Paise;
  net: Paise;
}
export interface PayrollPayment {
  id: ID;
  date: ISODate;
  ledgerId: ID;
  journalId: ID;
  lines: { employeeId: ID; amount: Paise }[];
  amount: Paise;
  status: "posted" | "cancelled";
  cancelReason?: string;
}
export type PayrollStatus = "draft" | "posted" | "cancelled";
export interface PayrollRun {
  id: ID;
  month: string;
  date: ISODate;
  status: PayrollStatus;
  note?: string;
  lines: PayrollLine[];
  gross: Paise;
  deductions: Paise;
  net: Paise;
  journalId?: ID;
  payments: PayrollPayment[];
  cancelReason?: string;
  version: number;
}
export interface PayrollPaymentInput {
  date: ISODate;
  ledgerId: ID;
  lines: { employeeId: ID; amount: Paise }[];
}

export class PayrollError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayrollError";
  }
}
const fail = (message: string): never => {
  throw new PayrollError(message);
};

export const SALARY_EXPENSE = acc.expense("Salary");
export const SALARY_PAYABLE = acc.provision("Salary Payable");
/** TDS on salary, section 192 (Duties & Taxes). */
export const SALARY_TDS = acc.tds("192");

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;

export function monthStart(month: string): ISODate {
  if (!MONTH.test(month)) fail("Choose a month.");
  return `${month}-01`;
}
export function monthEnd(month: string): ISODate {
  const [y, m] = monthStart(month).split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
export const daysInMonth = (month: string) => Number(monthEnd(month).slice(8));

/** Calendar days of the month the employee was on the rolls (joining to leaving). */
export function employedDays(
  employee: Pick<EmployeeInput, "joiningDate" | "leavingDate">,
  month: string,
): number {
  const from =
    employee.joiningDate > monthStart(month)
      ? employee.joiningDate
      : monthStart(month);
  const end = monthEnd(month);
  const to =
    employee.leavingDate && employee.leavingDate < end
      ? employee.leavingDate
      : end;
  return to < from ? 0 : daysBetween(from, to) + 1;
}

/** One earning head for the paid days, rounded half-up to whole paise. */
export const prorate = (amount: Paise, paidDays: number, days: number) =>
  mulDivRound(amount, Math.round(paidDays * 2), days * 2);

const sum = (rows: { amount: Paise }[] = []) =>
  rows.reduce((s, r) => s + r.amount, 0);
const text = (value: string | undefined, max: number, label: string) => {
  const clean = value?.trim() || undefined;
  if (clean && clean.length > max) fail(`${label} is too long.`);
  return clean;
};
const validDate = (date: string) =>
  DATE.test(date) && new Date(date).toISOString().slice(0, 10) === date;

/** A deduction's account: TDS, a payable (provision) or one of the firm's accounts. */
export function deductionAccount(row: DeductionHead): string {
  return row.account ?? acc.provision(row.head);
}
const ACCOUNT_KEY =
  /^(tds:[A-Z0-9]{1,10}|provision:\S.{0,149}|account:\S{1,64})$/;

function cleanHeads<T extends PayHead>(rows: T[], label: string): T[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    const head = row.head.trim();
    if (!head) fail(`Name each ${label} head.`);
    if (head.length > 40) fail(`${head.slice(0, 40)}… is too long a name.`);
    if (seen.has(head.toLowerCase())) fail(`${head} is listed twice.`);
    seen.add(head.toLowerCase());
    if (!Number.isSafeInteger(row.amount) || row.amount < 0)
      fail(`Enter a valid amount for ${head}.`);
    const account = (row as DeductionHead).account;
    if (account !== undefined && !ACCOUNT_KEY.test(account))
      fail(`Choose where ${head} is owed.`);
    return { ...row, head };
  });
}

/** Check and tidy an employee; `others` are the firm's other employees. */
export function cleanEmployee(
  input: EmployeeInput,
  others: Employee[],
  id?: ID,
): EmployeeInput {
  const name = input.name.trim();
  if (!name) fail("Enter the employee's name.");
  if (name.length > 100) fail("The name is too long.");
  const code = text(input.code, 20, "The code");
  if (
    code &&
    others.some(
      (e) => e.id !== id && e.code?.toLowerCase() === code.toLowerCase(),
    )
  )
    fail(`Another employee has the code ${code}.`);
  const pan = text(input.pan, 10, "The PAN")?.toUpperCase();
  if (pan && !PAN.test(pan)) fail("Enter a valid PAN, like ABCDE1234F.");
  const ifsc = text(input.ifsc, 11, "The IFSC")?.toUpperCase();
  if (ifsc && !IFSC.test(ifsc)) fail("Enter a valid IFSC, like HDFC0001234.");
  if (!validDate(input.joiningDate)) fail("Enter the joining date.");
  if (input.leavingDate !== undefined) {
    if (!validDate(input.leavingDate)) fail("Enter a valid leaving date.");
    if (input.leavingDate < input.joiningDate)
      fail("The leaving date is before the joining date.");
  }
  const earnings = cleanHeads(input.earnings, "earning");
  const deductions = cleanHeads(input.deductions, "deduction");
  if (earnings.length > 20 || deductions.length > 20)
    fail("Use at most 20 earning and 20 deduction heads.");
  return {
    name,
    code,
    designation: text(input.designation, 60, "The designation"),
    phone: text(input.phone, 20, "The phone number"),
    pan,
    joiningDate: input.joiningDate,
    leavingDate: input.leavingDate,
    bankName: text(input.bankName, 60, "The bank name"),
    bankAccount: text(input.bankAccount, 30, "The account number"),
    ifsc,
    active: input.active,
    earnings,
    deductions,
  };
}

/** Employees on the rolls in the month (and not switched off without a leaving date). */
export function payrollEmployees(employees: Employee[], month: string) {
  return employees.filter(
    (e) =>
      (e.active || !!e.leavingDate) &&
      employedDays(e, month) > 0 &&
      (e.earnings.length > 0 || e.deductions.length > 0),
  );
}

/** A new run's lines: everyone on the rolls, paid for the days employed. */
export function defaultPayrollLines(
  employees: Employee[],
  month: string,
): PayrollLineInput[] {
  return payrollEmployees(employees, month).map((e) => ({
    employeeId: e.id,
    paidDays: employedDays(e, month),
    earnings: e.earnings.map((r) => ({ ...r })),
    deductions: e.deductions.map((r) => ({ ...r })),
  }));
}

/** Work out one employee's pay for the month. */
export function computePayrollLine(
  input: PayrollLineInput,
  employee: Employee,
  month: string,
): PayrollLine {
  const days = daysInMonth(month);
  const employed = employedDays(employee, month);
  if (employed === 0)
    fail(`${employee.name} was not on the rolls in this month.`);
  const half = (n: number) => Number.isFinite(n) && Number.isInteger(n * 2);
  if (!half(input.paidDays) || input.paidDays < 0 || input.paidDays > employed)
    fail(
      `Paid days for ${employee.name} must be 0 to ${employed}, in half days.`,
    );
  const leaveDays = input.leaveDays || undefined;
  if (leaveDays !== undefined && (!half(leaveDays) || leaveDays > days))
    fail(`Enter valid leave days for ${employee.name}.`);
  const earnings = cleanHeads(input.earnings, "earning");
  const additions = cleanHeads(input.additions ?? [], "addition");
  const deductions = cleanHeads(input.deductions, "deduction");
  const paidEarnings = earnings.map((r) => ({
    head: r.head,
    amount: prorate(r.amount, input.paidDays, days),
  }));
  const gross = sum(paidEarnings) + sum(additions);
  const totalDeductions = sum(deductions);
  const net = gross - totalDeductions;
  if (net < 0) fail(`Deductions for ${employee.name} are more than the pay.`);
  return {
    employeeId: employee.id,
    employeeName: employee.name,
    employeeCode: employee.code,
    designation: employee.designation,
    paidDays: input.paidDays,
    leaveDays,
    daysInMonth: days,
    earnings,
    additions: additions.length ? additions : undefined,
    deductions,
    paidEarnings,
    gross,
    totalDeductions,
    net,
  };
}

/** Check a draft run; `runs` are the firm's runs (one live run per month). */
export function preparePayrollRun(
  input: PayrollRunInput,
  employees: Employee[],
  runs: Pick<PayrollRun, "id" | "month" | "status">[],
  id?: ID,
): Omit<PayrollRun, "id" | "version" | "payments" | "status"> {
  const start = monthStart(input.month);
  if (!validDate(input.date) || input.date < start)
    fail("The salary date must be in or after the month.");
  if (input.date > addDays(monthEnd(input.month), 92))
    fail("The salary date must be within three months of the month end.");
  if (
    runs.some(
      (r) => r.id !== id && r.month === input.month && r.status !== "cancelled",
    )
  )
    fail("This month already has a payroll run.");
  if (!input.lines.length) fail("Add at least one employee.");
  const seen = new Set<string>();
  const lines = input.lines.map((line) => {
    if (seen.has(line.employeeId)) fail("An employee is listed twice.");
    seen.add(line.employeeId);
    const employee =
      employees.find((e) => e.id === line.employeeId) ??
      fail("An employee on this run was not found.");
    return computePayrollLine(line, employee, input.month);
  });
  return {
    month: input.month,
    date: input.date,
    note: text(input.note, 300, "The note"),
    lines,
    gross: lines.reduce((s, l) => s + l.gross, 0),
    deductions: lines.reduce((s, l) => s + l.totalDeductions, 0),
    net: lines.reduce((s, l) => s + l.net, 0),
  };
}

type AccountCtx = Parameters<typeof describeAccount>[1] & {
  accounts?: CustomAccount[];
};

/** The run's one journal: Salary Dr gross, Salary Payable Cr net, deductions Cr. */
export function payrollJournalLines(
  run: Pick<PayrollRun, "lines" | "gross" | "net">,
  ctx: AccountCtx,
): JournalLine[] {
  const owed = new Map<string, number>();
  for (const line of run.lines)
    for (const d of line.deductions)
      if (d.amount)
        owed.set(
          deductionAccount(d),
          (owed.get(deductionAccount(d)) ?? 0) + d.amount,
        );
  const name = (key: string) => {
    try {
      return describeAccount(key, ctx).name;
    } catch {
      return fail("A deduction's account was not found.");
    }
  };
  const lines: JournalLine[] = [
    { account: SALARY_EXPENSE, name: "Salary", debit: run.gross, credit: 0 },
    {
      account: SALARY_PAYABLE,
      name: "Salary Payable",
      debit: 0,
      credit: run.net,
    },
    ...[...owed].map(([account, credit]) => ({
      account,
      name: name(account),
      debit: 0,
      credit,
    })),
  ].filter((l) => l.debit || l.credit);
  if (!run.gross) fail("There is no salary to post this month.");
  return lines;
}

/** Paid so far per employee, from the run's live payments. */
export function payrollPaid(run: Pick<PayrollRun, "payments">) {
  const paid = new Map<ID, Paise>();
  for (const p of run.payments)
    if (p.status === "posted")
      for (const l of p.lines)
        paid.set(l.employeeId, (paid.get(l.employeeId) ?? 0) + l.amount);
  return paid;
}

/** Check a salary payment against what the run still owes each employee. */
export function preparePayrollPayment(
  run: PayrollRun,
  input: PayrollPaymentInput,
): { lines: PayrollPaymentInput["lines"]; amount: Paise } {
  if (run.status !== "posted") fail("Post the payroll run before paying it.");
  if (!validDate(input.date) || input.date < run.date)
    fail("Pay on or after the salary date.");
  const paid = payrollPaid(run);
  const seen = new Set<string>();
  const lines = input.lines.filter((l) => l.amount !== 0);
  if (!lines.length) fail("Enter an amount to pay.");
  for (const l of lines) {
    if (seen.has(l.employeeId)) fail("An employee is listed twice.");
    seen.add(l.employeeId);
    const line =
      run.lines.find((r) => r.employeeId === l.employeeId) ??
      fail("This employee is not on the run.");
    if (!Number.isSafeInteger(l.amount) || l.amount < 0)
      fail("Enter a valid amount.");
    const due = line.net - (paid.get(l.employeeId) ?? 0);
    if (l.amount > due)
      fail(`${line.employeeName} is owed only ${(due / 100).toFixed(2)}.`);
  }
  return { lines, amount: sum(lines) };
}

/** Salary Payable Dr / cash or bank Cr. */
export function payrollPaymentLines(
  amount: Paise,
  ledger: { id: ID; name: string },
): JournalLine[] {
  return [
    {
      account: SALARY_PAYABLE,
      name: "Salary Payable",
      debit: amount,
      credit: 0,
    },
    {
      account: acc.ledger(ledger.id),
      name: ledger.name,
      debit: 0,
      credit: amount,
    },
  ];
}

/** Why a run can't be cancelled, or null. */
export function payrollCancelBlocker(run: PayrollRun): string | null {
  if (run.status === "cancelled") return "This run is already cancelled.";
  if (run.payments.some((p) => p.status === "posted"))
    return "Cancel the salary payments of this run first.";
  return null;
}

/** Journals a payroll run or payment owns; they change only through Payroll. */
export function payrollJournalOwner(
  runs: PayrollRun[] | undefined,
  voucherId: ID,
): PayrollRun | undefined {
  return runs?.find(
    (r) =>
      r.journalId === voucherId ||
      r.payments.some((p) => p.journalId === voucherId),
  );
}

export const PAYROLL_JOURNAL =
  "This salary entry belongs to a payroll run: cancel it from Payroll.";

export const payrollNarration = (month: string) =>
  `Salary for ${monthName(month)} (payroll)`;
export const payrollPaymentNarration = (month: string, count: number) =>
  `Salary paid for ${monthName(month)} to ${count} employee${count === 1 ? "" : "s"} (payroll)`;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
/** "2026-11" → "November 2026" */
export function monthName(month: string): string {
  return `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}
