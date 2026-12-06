import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { v7 as uuidv7 } from "uuid";
import { IdempotencyHeaders, IdParams } from "@repo/contracts";
import {
  Employee,
  EmployeeInput,
  PayrollCancelInput,
  PayrollPaymentInput,
  PayrollPaymentParams,
  PayrollRun,
  PayrollRunInput,
} from "@repo/contracts/src/payroll";
import {
  cancelVoucher,
  cleanEmployee,
  createJournal,
  payrollCancelBlocker,
  payrollJournalLines,
  payrollNarration,
  payrollPaymentLines,
  payrollPaymentNarration,
  preparePayrollPayment,
  preparePayrollRun,
  type JournalLine,
  type PayrollRun as CoreRun,
} from "@repo/core";
import type { Db } from "@repo/backend/db/client";
import { employees, payrollRuns } from "@repo/backend/db/schema/payroll";
import { AppError } from "@repo/backend/lib/app-error";
import { withFirmWrite } from "@repo/backend/lib/firm-write";
import { requireFeature } from "@repo/backend/modules/features/features.repo";
import { expectedVersion } from "@repo/backend/modules/masters/shared";
import {
  idemOf,
  rememberAnswer,
  replayOf,
} from "@repo/backend/modules/vouchers/idempotency";
import { saveChanges } from "@repo/backend/modules/vouchers/persist";
import { loadEmployees, loadRun, loadRuns } from "./payroll.repo";
import {
  loadBooks,
  type Actor,
  type Snapshot,
} from "@repo/backend/modules/vouchers/snapshot";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const readOnly = {
  isolationLevel: "repeatable read",
  accessMode: "read only",
} as const;

/** Core rules explain problems in plain words. */
function rule<T>(work: () => T): T {
  try {
    return work();
  } catch (err) {
    if (err instanceof AppError || !(err instanceof Error)) throw err;
    throw new AppError("INVALID_PAYROLL", err.message, 422);
  }
}

/** An employee just written, read back inside the same transaction. */
async function savedEmployee(tx: Tx, firmId: string, id: string) {
  const row = (await loadEmployees(tx, firmId)).find((e) => e.id === id);
  if (!row)
    throw new AppError("NOT_FOUND", "This employee was not found.", 404);
  return row;
}

async function writeRun(tx: Tx, firmId: string, run: CoreRun, extra = {}) {
  await tx
    .update(payrollRuns)
    .set({
      month: run.month,
      date: run.date,
      status: run.status,
      note: run.note ?? null,
      lines: run.lines,
      payments: run.payments,
      gross: run.gross,
      deductions: run.deductions,
      net: run.net,
      journalId: run.journalId ?? null,
      cancelReason: run.cancelReason ?? null,
      version: sql`${payrollRuns.version} + 1`,
      updatedAt: new Date(),
      ...extra,
    })
    .where(and(eq(payrollRuns.firmId, firmId), eq(payrollRuns.id, run.id)));
  return loadRun(tx, firmId, run.id);
}

/** Save one journal through the books (period lock, numbering, edit log). */
async function postJournal(
  tx: Tx,
  firmId: string,
  actor: Actor,
  input: { date: string; narration: string },
  lines: (snap: Snapshot) => JournalLine[],
) {
  const snap = await loadBooks(tx, firmId, actor, {});
  const voucher = rule(() =>
    createJournal(snap.books, { ...input, lines: lines(snap) }),
  );
  const saved = await saveChanges(tx, firmId, actor, snap);
  return saved.idOf(voucher.id);
}

async function cancelJournal(
  tx: Tx,
  firmId: string,
  actor: Actor,
  id: string,
  reason: string,
) {
  const snap = await loadBooks(tx, firmId, actor, { vouchers: [id] });
  rule(() => cancelVoucher(snap.books, id, reason, new Date().toISOString()));
  await saveChanges(tx, firmId, actor, snap);
}

/**
 * Basic payroll (doc 37, T48): employees, monthly runs, the salary journal,
 * salary payments and their cancellation. Salaries are sensitive: every
 * route needs the accounts right, and the module must be switched on.
 */
export async function payrollRoutes(app: FastifyInstance, { db }: { db: Db }) {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const right = app.inFirm("accounts");
  const actorOf = (req: { user: { id: string; name: string } }) => ({
    id: req.user.id,
    name: req.user.name,
  });

  typed.get(
    "/payroll/employees",
    { preHandler: right, schema: { response: { 200: z.array(Employee) } } },
    async (req) =>
      db.transaction(async (tx) => {
        await requireFeature(tx, req.firm.id, "payroll");
        return loadEmployees(tx, req.firm.id);
      }, readOnly),
  );

  const saveEmployee = (
    firmId: string,
    input: EmployeeInput,
    id?: string,
    version?: number,
  ) =>
    withFirmWrite(db, firmId, async (tx) => {
      await requireFeature(tx, firmId, "payroll");
      const all = await loadEmployees(tx, firmId);
      const clean = rule(() => cleanEmployee(input, all, id));
      const values = {
        ...Object.fromEntries(
          Object.entries(clean).map(([k, v]) => [k, v ?? null]),
        ),
      } as typeof employees.$inferInsert;
      if (!id) {
        const newId = uuidv7();
        await tx.insert(employees).values({ ...values, id: newId, firmId });
        return savedEmployee(tx, firmId, newId);
      }
      const current = all.find((e) => e.id === id);
      if (!current)
        throw new AppError("NOT_FOUND", "This employee was not found.", 404);
      if (current.version !== version)
        throw new AppError(
          "EDITED_ELSEWHERE",
          "Someone else changed this employee. Reload and try again.",
          409,
        );
      await tx
        .update(employees)
        .set({
          ...values,
          version: sql`${employees.version} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(employees.firmId, firmId), eq(employees.id, id)));
      return savedEmployee(tx, firmId, id);
    });

  typed.post(
    "/payroll/employees",
    {
      preHandler: right,
      schema: { body: EmployeeInput, response: { 201: Employee } },
    },
    async (req, reply) =>
      reply.code(201).send(await saveEmployee(req.firm.id, req.body)),
  );

  typed.put(
    "/payroll/employees/:id",
    {
      preHandler: right,
      schema: {
        params: IdParams,
        body: EmployeeInput,
        response: { 200: Employee },
      },
    },
    async (req) =>
      saveEmployee(
        req.firm.id,
        req.body,
        req.params.id,
        expectedVersion(req.headers["if-match"]),
      ),
  );

  typed.get(
    "/payroll/runs",
    { preHandler: right, schema: { response: { 200: z.array(PayrollRun) } } },
    async (req) =>
      db.transaction(async (tx) => {
        await requireFeature(tx, req.firm.id, "payroll");
        return loadRuns(tx, req.firm.id);
      }, readOnly),
  );

  // A draft run: saved and changed freely until posted.
  const saveRun = (
    firmId: string,
    input: PayrollRunInput,
    id?: string,
    version?: number,
  ) =>
    withFirmWrite(db, firmId, async (tx) => {
      await requireFeature(tx, firmId, "payroll");
      const all = await loadEmployees(tx, firmId);
      const runs = await loadRuns(tx, firmId);
      const prepared = rule(() => preparePayrollRun(input, all, runs, id));
      const values = { ...prepared, note: prepared.note ?? null };
      if (!id) {
        const newId = uuidv7();
        await tx
          .insert(payrollRuns)
          .values({ ...values, id: newId, firmId, status: "draft" });
        return loadRun(tx, firmId, newId);
      }
      const run = await loadRun(tx, firmId, id, version);
      if (run.status !== "draft")
        throw new AppError(
          "INVALID_PAYROLL",
          "A posted run can't be changed; cancel it and run the month again.",
          409,
        );
      return writeRun(tx, firmId, { ...run, ...prepared });
    });

  typed.post(
    "/payroll/runs",
    {
      preHandler: right,
      schema: { body: PayrollRunInput, response: { 201: PayrollRun } },
    },
    async (req, reply) =>
      reply.code(201).send(await saveRun(req.firm.id, req.body)),
  );

  typed.put(
    "/payroll/runs/:id",
    {
      preHandler: right,
      schema: {
        params: IdParams,
        body: PayrollRunInput,
        response: { 200: PayrollRun },
      },
    },
    async (req) =>
      saveRun(
        req.firm.id,
        req.body,
        req.params.id,
        expectedVersion(req.headers["if-match"]),
      ),
  );

  // Post: one journal, Salary Dr / Salary Payable Cr / deductions Cr.
  typed.post(
    "/payroll/runs/:id/post",
    {
      preHandler: right,
      schema: { params: IdParams, response: { 200: PayrollRun } },
    },
    async (req) => {
      const version = expectedVersion(req.headers["if-match"]);
      const firmId = req.firm.id;
      return withFirmWrite(db, firmId, async (tx) => {
        await requireFeature(tx, firmId, "payroll");
        const run = await loadRun(tx, firmId, req.params.id, version);
        if (run.status !== "draft")
          throw new AppError(
            "INVALID_PAYROLL",
            "Only a draft can be posted.",
            409,
          );
        // Re-check the lines against today's masters before posting.
        const all = await loadEmployees(tx, firmId);
        const runs = await loadRuns(tx, firmId);
        const prepared = rule(() => preparePayrollRun(run, all, runs, run.id));
        const journalId = await postJournal(
          tx,
          firmId,
          actorOf(req),
          { date: run.date, narration: payrollNarration(run.month) },
          ({ books }) =>
            rule(() => {
              for (const line of prepared.lines)
                for (const d of line.deductions)
                  if (
                    d.account?.startsWith("account:") &&
                    !books.accounts?.some(
                      (a) => `account:${a.id}` === d.account,
                    )
                  )
                    throw new Error(`The account for ${d.head} was not found.`);
              return payrollJournalLines(prepared, books);
            }),
        );
        return writeRun(
          tx,
          firmId,
          { ...run, ...prepared, status: "posted", journalId },
          { postedAt: new Date() },
        );
      });
    },
  );

  // A draft is discarded; a posted run's journal is cancelled (payments first).
  typed.post(
    "/payroll/runs/:id/cancel",
    {
      preHandler: right,
      schema: {
        params: IdParams,
        body: PayrollCancelInput,
        response: { 200: PayrollRun },
      },
    },
    async (req) => {
      const version = expectedVersion(req.headers["if-match"]);
      const firmId = req.firm.id;
      return withFirmWrite(db, firmId, async (tx) => {
        await requireFeature(tx, firmId, "payroll");
        const run = await loadRun(tx, firmId, req.params.id, version);
        const blocked = payrollCancelBlocker(run);
        if (blocked) throw new AppError("CANNOT_CANCEL", blocked, 409);
        if (run.status === "posted" && run.journalId)
          await cancelJournal(
            tx,
            firmId,
            actorOf(req),
            run.journalId,
            req.body.reason,
          );
        return writeRun(
          tx,
          firmId,
          { ...run, status: "cancelled", cancelReason: req.body.reason },
          { cancelledAt: new Date() },
        );
      });
    },
  );

  // Pay net salary from cash or bank: Salary Payable Dr / cash-bank Cr.
  typed.post(
    "/payroll/runs/:id/payments",
    {
      preHandler: right,
      schema: {
        params: IdParams,
        headers: IdempotencyHeaders,
        body: PayrollPaymentInput,
        response: { 201: PayrollRun },
      },
    },
    async (req, reply) => {
      const firmId = req.firm.id;
      const idem = idemOf(String(req.headers["idempotency-key"]), {
        firmId,
        route: `${req.method} ${req.url}`,
        body: req.body,
      });
      const result = await withFirmWrite(db, firmId, async (tx) => {
        const replay = idem && (await replayOf<CoreRun>(tx, req.user.id, idem));
        if (replay) return replay;
        const version = expectedVersion(req.headers["if-match"]);
        await requireFeature(tx, firmId, "payroll");
        const run = await loadRun(tx, firmId, req.params.id, version);
        const { lines, amount } = rule(() =>
          preparePayrollPayment(run, req.body),
        );
        const journalId = await postJournal(
          tx,
          firmId,
          actorOf(req),
          {
            date: req.body.date,
            narration: payrollPaymentNarration(run.month, lines.length),
          },
          ({ books, deleted }) => {
            const ledger = books.ledgers.find(
              (l) => l.id === req.body.ledgerId,
            );
            if (!ledger || deleted.has(ledger.id))
              throw new AppError(
                "INVALID_PAYROLL",
                "Choose one of your cash or bank accounts.",
                422,
              );
            return payrollPaymentLines(amount, ledger);
          },
        );
        const saved = await writeRun(tx, firmId, {
          ...run,
          payments: [
            ...run.payments,
            {
              id: uuidv7(),
              date: req.body.date,
              ledgerId: req.body.ledgerId,
              journalId,
              lines,
              amount,
              status: "posted",
            },
          ],
        });
        if (idem) await rememberAnswer(tx, req.user.id, idem, 201, saved);
        return saved;
      });
      return reply.code(201).send(result);
    },
  );

  typed.post(
    "/payroll/runs/:id/payments/:paymentId/cancel",
    {
      preHandler: right,
      schema: {
        params: PayrollPaymentParams,
        body: PayrollCancelInput,
        response: { 200: PayrollRun },
      },
    },
    async (req) => {
      const version = expectedVersion(req.headers["if-match"]);
      const firmId = req.firm.id;
      return withFirmWrite(db, firmId, async (tx) => {
        await requireFeature(tx, firmId, "payroll");
        const run = await loadRun(tx, firmId, req.params.id, version);
        const payment = run.payments.find((p) => p.id === req.params.paymentId);
        if (!payment || payment.status !== "posted")
          throw new AppError("NOT_FOUND", "This payment is not live.", 404);
        await cancelJournal(
          tx,
          firmId,
          actorOf(req),
          payment.journalId,
          req.body.reason,
        );
        return writeRun(tx, firmId, {
          ...run,
          payments: run.payments.map((p) =>
            p.id === payment.id
              ? {
                  ...p,
                  status: "cancelled" as const,
                  cancelReason: req.body.reason,
                }
              : p,
          ),
        });
      });
    },
  );
}
