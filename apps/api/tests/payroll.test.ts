import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { newRequestId } from "@repo/contracts";
import { schema } from "@repo/backend/db/client";
import { catalogFixture } from "./catalog-fixture";

type Run = {
  id: string;
  version: number;
  status: string;
  journalId?: string;
  net: number;
  gross: number;
  lines: { employeeId: string; paidDays: number; gross: number; net: number }[];
  payments: { id: string; status: string; journalId: string }[];
};
type Doc = { sections: { rows: { cells: unknown[] }[] }[] };

test(
  "payroll: employees, a monthly run, its journal, payments and payslip data (T48)",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 120_000 },
  async () => {
    const f = await catalogFixture("payroll");
    const { owner, call, ok, db } = f;
    const firmId = f.firmId();
    const match = (version: number) => ({ "if-match": String(version) });
    try {
      // Off: the module's API is refused.
      assert.equal(
        (await call(owner, "GET", "/v1/payroll/employees")).statusCode,
        409,
      );
      await ok(
        owner,
        "PUT",
        "/v1/settings/features",
        { payroll: true },
        match(0),
      );
      // Salaries are never shown to sales-only roles.
      const sales = await f.account("sales");
      const viewer = await f.account("viewer");
      await db.insert(schema.member).values([
        { organizationId: firmId, userId: sales.id, role: "sales" },
        { organizationId: firmId, userId: viewer.id, role: "viewer" },
      ]);
      assert.equal(
        (await call(sales, "GET", "/v1/payroll/runs")).statusCode,
        403,
      );

      const employee = (name: string, joiningDate: string, extra = {}) =>
        ok<{ id: string; version: number }>(
          owner,
          "POST",
          "/v1/payroll/employees",
          {
            name,
            joiningDate,
            active: true,
            earnings: [
              { head: "Basic", amount: 2000000 },
              { head: "HRA", amount: 1000000 },
            ],
            deductions: [],
            ...extra,
          },
        );
      const asha = await employee("Asha", "2025-04-01", {
        code: `A${f.tag}`,
        pan: "abcde1234f",
        deductions: [
          { head: "TDS on salary", amount: 200000, account: "tds:192" },
        ],
      });
      const ravi = await employee("Ravi", "2026-11-16");
      const dupe = await call(owner, "POST", "/v1/payroll/employees", {
        name: "Other",
        code: `a${f.tag}`,
        joiningDate: "2026-01-01",
        active: true,
        earnings: [],
        deductions: [],
      });
      assert.equal(dupe.statusCode, 422, dupe.body);

      // Ravi joined on 16 Nov: 15 of 30 days, each head prorated.
      const input = {
        month: "2026-11",
        date: "2026-11-30",
        lines: [
          {
            employeeId: asha.id,
            paidDays: 29.5,
            leaveDays: 1,
            earnings: [
              { head: "Basic", amount: 2000000 },
              { head: "HRA", amount: 1000000 },
            ],
            additions: [{ head: "Bonus", amount: 100000 }],
            deductions: [
              { head: "TDS on salary", amount: 200000, account: "tds:192" },
              { head: "Advance recovery", amount: 50000 },
            ],
          },
          {
            employeeId: ravi.id,
            paidDays: 15,
            earnings: [
              { head: "Basic", amount: 2000000 },
              { head: "HRA", amount: 1000000 },
            ],
            deductions: [],
          },
        ],
      };
      const tooMany = await call(owner, "POST", "/v1/payroll/runs", {
        ...input,
        lines: [{ ...input.lines[1], paidDays: 16 }],
      });
      assert.equal(tooMany.statusCode, 422, tooMany.body);
      let run = await ok<Run>(owner, "POST", "/v1/payroll/runs", input);
      assert.equal(run.status, "draft");
      // 29.5/30 of 20,000 and 10,000 = 19,666.67 + 9,833.33, + 1,000 bonus.
      assert.equal(run.lines[0].gross, 1966667 + 983333 + 100000);
      assert.equal(run.lines[0].net, run.lines[0].gross - 250000);
      assert.equal(run.lines[1].gross, 1500000);
      const second = await call(owner, "POST", "/v1/payroll/runs", input);
      assert.equal(second.statusCode, 422, second.body);

      // Posting respects period locks.
      await db
        .insert(schema.bookControls)
        .values({ firmId, closedThrough: "2026-11-30" });
      const locked = await call(
        owner,
        "POST",
        `/v1/payroll/runs/${run.id}/post`,
        {},
        match(run.version),
      );
      assert.equal(locked.statusCode, 409, locked.body);
      assert.match(locked.body, /PERIOD_CLOSED/);
      await db
        .update(schema.bookControls)
        .set({ closedThrough: null })
        .where(eq(schema.bookControls.firmId, firmId));

      run = await ok<Run>(
        owner,
        "POST",
        `/v1/payroll/runs/${run.id}/post`,
        {},
        match(run.version),
      );
      assert.equal(run.status, "posted");
      const journal = await ok<{
        voucher: { status: string; amount: number };
        postings: { account: string; debit: number; credit: number }[];
      }>(owner, "GET", `/v1/vouchers/${run.journalId}`);
      const posting = (account: string) =>
        journal.postings.find((p) => p.account === account);
      assert.equal(posting("expense:Salary")?.debit, run.gross);
      assert.equal(posting("provision:Salary Payable")?.credit, run.net);
      assert.equal(posting("tds:192")?.credit, 200000);
      assert.equal(posting("provision:Advance recovery")?.credit, 50000);
      // Posted runs can't be edited, and the journal changes only from Payroll.
      assert.equal(
        (
          await call(
            owner,
            "PUT",
            `/v1/payroll/runs/${run.id}`,
            input,
            match(run.version),
          )
        ).statusCode,
        409,
      );
      const direct = await call(
        owner,
        "POST",
        `/v1/vouchers/${run.journalId}/cancel`,
        { reason: "x" },
        match(1),
      );
      assert.equal(direct.statusCode, 409, direct.body);
      assert.match(direct.body, /SYSTEM_MANAGED/);

      // Pay Asha from cash; more than she is owed is refused.
      const [cash] = await ok<{ id: string }[]>(
        owner,
        "GET",
        "/v1/ledgers?kind=cash",
      );
      const over = await call(
        owner,
        "POST",
        `/v1/payroll/runs/${run.id}/payments`,
        {
          date: "2026-12-01",
          ledgerId: cash.id,
          lines: [{ employeeId: ravi.id, amount: 1500001 }],
        },
        match(run.version),
      );
      assert.equal(over.statusCode, 422, over.body);
      const key = {
        ...match(run.version),
        "idempotency-key": newRequestId(randomUUID()),
      };
      const payment = {
        date: "2026-12-01",
        ledgerId: cash.id,
        lines: [{ employeeId: asha.id, amount: run.lines[0].net }],
      };
      const paid = await ok<Run>(
        owner,
        "POST",
        `/v1/payroll/runs/${run.id}/payments`,
        payment,
        key,
      );
      const replay = await ok<Run>(
        owner,
        "POST",
        `/v1/payroll/runs/${run.id}/payments`,
        payment,
        key,
      );
      assert.equal(replay.payments.length, 1);
      run = paid;

      // Reports: owner sees salaries; a viewer (reports right only) does not.
      const report = (who: typeof owner, name: string) =>
        call(who, "POST", "/v1/reports/export", {
          report: name,
          from: "2026-11-01",
          to: "2026-12-31",
          includeNarration: false,
          includeZeroBalances: false,
        });
      const register = (await report(owner, "payroll-register")).json<Doc>();
      assert.equal(register.sections[0].rows.at(-1)?.cells.at(-1), run.net);
      const payable = (await report(owner, "salary-payable")).json<Doc>();
      assert.equal(
        payable.sections[0].rows.at(-1)?.cells.at(-1),
        run.lines[1].net,
      );
      assert.equal((await report(viewer, "payroll-register")).statusCode, 422);

      // Cancel order: payments first, then the run (its journal is cancelled).
      const early = await call(
        owner,
        "POST",
        `/v1/payroll/runs/${run.id}/cancel`,
        { reason: "Wrong days" },
        match(run.version),
      );
      assert.equal(early.statusCode, 409, early.body);
      run = await ok<Run>(
        owner,
        "POST",
        `/v1/payroll/runs/${run.id}/payments/${run.payments[0].id}/cancel`,
        { reason: "Paid twice" },
        match(run.version),
      );
      assert.equal(run.payments[0].status, "cancelled");
      run = await ok<Run>(
        owner,
        "POST",
        `/v1/payroll/runs/${run.id}/cancel`,
        { reason: "Wrong days" },
        match(run.version),
      );
      assert.equal(run.status, "cancelled");
      const after = await ok<{ voucher: { status: string } }>(
        owner,
        "GET",
        `/v1/vouchers/${run.journalId}`,
      );
      assert.equal(after.voucher.status, "cancelled");
      // The month is free again.
      await ok<Run>(owner, "POST", "/v1/payroll/runs", input);

      // The firm export carries employees and runs.
      const data = await f.exported<{
        employees: unknown[];
        payrollRuns: unknown[];
      }>();
      assert.equal(data.employees.length, 2);
      assert.equal(data.payrollRuns.length, 2);
      // …and restores into a new firm with every id remapped.
      const text = (
        await ok<{ text: string }>(owner, "GET", "/v1/backup/export")
      ).text;
      const preview = await ok<{ previewId: string }>(
        owner,
        "POST",
        "/v1/backup/restore-preview",
        { text, name: `Payroll copy ${f.tag}` },
      );
      const restored = await call(owner, "POST", "/v1/backup/restore", {
        text,
        previewId: preview.previewId,
        confirmNewFirm: true,
        acknowledgeMissingAttachments: true,
      });
      assert.ok(restored.statusCode < 300, restored.body);
    } finally {
      await f.close();
    }
  },
);
