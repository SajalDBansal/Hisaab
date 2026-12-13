import { z } from "zod";
import { Id, IsoDate, NonNegativePaise, Paise, requiredText } from "./common";

// Basic payroll (doc 37, T48): no PF/ESI/PT; deductions are typed lines.

const Head = z.string().trim().min(1, "Name each head.").max(40);
export const PayHead = z.object({ head: Head, amount: NonNegativePaise });
/** `account`: tds:<section>, provision:<name> or account:<id>; missing = a payable named after the head. */
export const DeductionHead = PayHead.extend({
  account: z
    .string()
    .regex(
      /^(tds:[A-Z0-9]{1,10}|provision:\S.{0,149}|account:\S{1,64})$/,
      "Choose where the deduction is owed.",
    )
    .optional(),
});
const Heads = z.array(PayHead).max(20);
const Deductions = z.array(DeductionHead).max(20);
const Optional = (max: number) => z.string().max(max).optional();

export const EmployeeInput = z.object({
  name: requiredText("Enter the employee's name.", 100),
  code: Optional(20),
  designation: Optional(60),
  phone: Optional(20),
  pan: Optional(10),
  joiningDate: IsoDate,
  leavingDate: IsoDate.optional(),
  bankName: Optional(60),
  bankAccount: Optional(30),
  ifsc: Optional(11),
  active: z.boolean(),
  earnings: Heads,
  deductions: Deductions,
});
export const Employee = EmployeeInput.extend({
  id: Id,
  version: z.number().int(),
});

const Days = z.number().min(0).max(31);
export const PayrollLineInput = z.object({
  employeeId: Id,
  paidDays: Days,
  leaveDays: Days.optional(),
  earnings: Heads,
  additions: Heads.optional(),
  deductions: Deductions,
});
export const PayrollRunInput = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month."),
  date: IsoDate,
  note: Optional(300),
  lines: z
    .array(PayrollLineInput)
    .min(1, "Add at least one employee.")
    .max(500),
});
export const PayrollLine = PayrollLineInput.extend({
  employeeName: z.string(),
  employeeCode: z.string().optional(),
  designation: z.string().optional(),
  daysInMonth: z.number().int(),
  paidEarnings: Heads,
  gross: Paise,
  totalDeductions: Paise,
  net: Paise,
});
export const PayrollPaymentLine = z.object({
  employeeId: Id,
  amount: NonNegativePaise,
});
export const PayrollPayment = z.object({
  id: Id,
  date: IsoDate,
  ledgerId: Id,
  journalId: Id,
  lines: z.array(PayrollPaymentLine),
  amount: Paise,
  status: z.enum(["posted", "cancelled"]),
  cancelReason: z.string().optional(),
});
export const PayrollRun = z.object({
  id: Id,
  month: z.string(),
  date: IsoDate,
  status: z.enum(["draft", "posted", "cancelled"]),
  note: z.string().optional(),
  lines: z.array(PayrollLine),
  gross: Paise,
  deductions: Paise,
  net: Paise,
  journalId: Id.optional(),
  payments: z.array(PayrollPayment),
  cancelReason: z.string().optional(),
  version: z.number().int(),
});
export const PayrollPaymentInput = z.object({
  date: IsoDate,
  ledgerId: Id,
  lines: z.array(PayrollPaymentLine).min(1, "Choose whom to pay.").max(500),
});
export const PayrollCancelInput = z.object({
  reason: requiredText("Say why you're cancelling.", 200),
});
export const PayrollPaymentParams = z.object({ id: Id, paymentId: Id });

export type EmployeeInput = z.infer<typeof EmployeeInput>;
export type PayrollRunInput = z.infer<typeof PayrollRunInput>;
export type PayrollPaymentInput = z.infer<typeof PayrollPaymentInput>;
