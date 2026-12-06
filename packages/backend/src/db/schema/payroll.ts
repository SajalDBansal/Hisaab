import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  DeductionHead,
  PayHead,
  PayrollLine,
  PayrollPayment,
} from "@repo/core";
import { organization } from "./auth";
import { moment, paise, primaryId, stamps } from "./columns";
import { vouchers } from "./vouchers";

const firmId = () =>
  uuid("firm_id")
    .notNull()
    .references(() => organization.id, { onDelete: "restrict" });

/**
 * Employees (doc 37, T48) with a fixed monthly salary structure. Never
 * deleted: switched off or given a leaving date, since runs point at them.
 */
export const employees = pgTable(
  "employees",
  {
    id: primaryId(),
    firmId: firmId(),
    name: text("name").notNull(),
    code: text("code"),
    designation: text("designation"),
    phone: text("phone"),
    pan: text("pan"),
    joiningDate: date("joining_date", { mode: "string" }).notNull(),
    leavingDate: date("leaving_date", { mode: "string" }),
    bankName: text("bank_name"),
    bankAccount: text("bank_account"),
    ifsc: text("ifsc"),
    active: boolean("active").notNull().default(true),
    earnings: jsonb("earnings").$type<PayHead[]>().notNull().default([]),
    deductions: jsonb("deductions")
      .$type<DeductionHead[]>()
      .notNull()
      .default([]),
    ...stamps,
  },
  (t) => [
    uniqueIndex("employees_firm_code_idx")
      .on(t.firmId, sql`lower(${t.code})`)
      .where(sql`${t.code} is not null`),
  ],
);

/**
 * A month's payroll run: draft until posted; posting saves one journal
 * (`journal_id`), payments are journals listed in `payments`. One live
 * (draft or posted) run per firm and month.
 */
export const payrollRuns = pgTable(
  "payroll_runs",
  {
    id: primaryId(),
    firmId: firmId(),
    month: text("month").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    status: text("status", { enum: ["draft", "posted", "cancelled"] })
      .notNull()
      .default("draft"),
    note: text("note"),
    lines: jsonb("lines").$type<PayrollLine[]>().notNull(),
    payments: jsonb("payments").$type<PayrollPayment[]>().notNull().default([]),
    gross: paise("gross"),
    deductions: paise("deductions"),
    net: paise("net"),
    journalId: uuid("journal_id").references(() => vouchers.id, {
      onDelete: "restrict",
    }),
    cancelReason: text("cancel_reason"),
    postedAt: moment("posted_at"),
    cancelledAt: moment("cancelled_at"),
    ...stamps,
  },
  (t) => [
    uniqueIndex("payroll_runs_firm_month_idx")
      .on(t.firmId, t.month)
      .where(sql`${t.status} <> 'cancelled'`),
    index("payroll_runs_journal_idx").on(t.journalId),
  ],
);
