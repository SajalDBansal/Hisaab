import { and, eq, or, sql } from "drizzle-orm";
import {
  PAYROLL_JOURNAL,
  type Employee as CoreEmployee,
  type PayrollRun as CoreRun,
} from "@repo/core";
import type { Db } from "@repo/backend/db/client";
import { employees, payrollRuns } from "@repo/backend/db/schema/payroll";
import { AppError } from "@repo/backend/lib/app-error";

type Reader = Pick<Db, "select">;

/** Drop database nulls so rows match the core's optional fields. */
const tidy = <T extends Record<string, unknown>>(row: T) =>
  Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as T;

export const employeeOf = (
  row: typeof employees.$inferSelect,
): CoreEmployee => {
  const { firmId: _f, createdAt: _c, updatedAt: _u, ...rest } = tidy(row);
  return rest as CoreEmployee;
};
export const runOf = (row: typeof payrollRuns.$inferSelect): CoreRun => {
  const {
    firmId: _f,
    createdAt: _c,
    updatedAt: _u,
    postedAt: _p,
    cancelledAt: _x,
    ...rest
  } = tidy(row);
  return rest as CoreRun;
};

export async function loadEmployees(db: Reader, firmId: string) {
  const rows = await db
    .select()
    .from(employees)
    .where(eq(employees.firmId, firmId))
    .orderBy(employees.name);
  return rows.map(employeeOf);
}
export async function loadRuns(db: Reader, firmId: string) {
  const rows = await db
    .select()
    .from(payrollRuns)
    .where(eq(payrollRuns.firmId, firmId))
    .orderBy(sql`${payrollRuns.month} desc`, payrollRuns.createdAt);
  return rows.map(runOf);
}
export async function loadRun(
  db: Reader,
  firmId: string,
  id: string,
  version?: number,
) {
  const [row] = await db
    .select()
    .from(payrollRuns)
    .where(and(eq(payrollRuns.firmId, firmId), eq(payrollRuns.id, id)));
  if (!row)
    throw new AppError("NOT_FOUND", "This payroll run was not found.", 404);
  if (version !== undefined && row.version !== version)
    throw new AppError(
      "EDITED_ELSEWHERE",
      "Someone else changed this payroll run. Reload and try again.",
      409,
    );
  return runOf(row);
}

/** Payroll journals change only through Payroll (doc 37, T48). */
export async function assertPayrollJournalEditable(
  db: Reader,
  firmId: string,
  voucherId: string,
) {
  const [owner] = await db
    .select({ id: payrollRuns.id })
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.firmId, firmId),
        or(
          eq(payrollRuns.journalId, voucherId),
          sql`${payrollRuns.payments} @> ${JSON.stringify([{ journalId: voucherId }])}::jsonb`,
        ),
      ),
    )
    .limit(1);
  if (owner) throw new AppError("SYSTEM_MANAGED", PAYROLL_JOURNAL, 409);
}

/** Runs for the payroll reports; only for roles with the accounts right. */
export async function loadPayrollRuns(db: Reader, firmId: string) {
  return loadRuns(db, firmId);
}
