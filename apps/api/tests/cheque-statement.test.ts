import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CHEQUE_LAYOUT } from "@repo/core";
import { catalogFixture } from "./catalog-fixture";

type LedgerRow = {
  id: string;
  kind: string;
  version: number;
  chequeLayout?: typeof DEFAULT_CHEQUE_LAYOUT;
};

test(
  "cheque layouts per bank account and the party statement (T46)",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 120_000 },
  async () => {
    const f = await catalogFixture("cheque");
    const { owner, call, ok, today } = f;
    try {
      const bank = await ok<LedgerRow>(owner, "POST", "/v1/ledgers", {
        name: "HDFC Current",
        kind: "bank",
        shortName: "HDFC",
        openingBalance: 5000000,
      });
      const cash = (await ok<LedgerRow[]>(owner, "GET", "/v1/ledgers")).find(
        (l) => l.kind === "cash",
      ) as LedgerRow;
      const put = (id: string, version: number, layout: object | null) =>
        call(
          owner,
          "PUT",
          `/v1/ledgers/${id}/cheque-layout`,
          { layout },
          { "if-match": String(version) },
        );
      const layout = {
        ...DEFAULT_CHEQUE_LAYOUT,
        payee: { ...DEFAULT_CHEQUE_LAYOUT.payee, x: 22 },
      };
      // Only bank accounts; stale versions and fields off the leaf are refused.
      assert.equal((await put(cash.id, cash.version, layout)).statusCode, 409);
      assert.equal(
        (await put(bank.id, bank.version + 5, layout)).statusCode,
        409,
      );
      const off = await put(bank.id, bank.version, {
        ...layout,
        figures: { x: 300, y: 10 },
      });
      assert.equal(off.statusCode, 400, off.body);
      const saved = await put(bank.id, bank.version, layout);
      assert.equal(saved.statusCode, 200, saved.body);
      assert.equal(saved.json<LedgerRow>().chequeLayout?.payee.x, 22);
      const listed = (await ok<LedgerRow[]>(owner, "GET", "/v1/ledgers")).find(
        (l) => l.id === bank.id,
      ) as LedgerRow;
      assert.deepEqual(listed.chequeLayout, layout);
      // The firm export carries it.
      const data = await f.exported<{
        ledgers: { id: string; chequeLayout?: unknown }[];
      }>();
      assert.deepEqual(
        data.ledgers.find((l) => l.id === bank.id)?.chequeLayout,
        layout,
      );
      // Back to the standard leaf.
      const reset = await put(bank.id, listed.version, null);
      assert.equal(reset.statusCode, 200, reset.body);
      assert.equal(reset.json<LedgerRow>().chequeLayout, undefined);

      // A supplier paid by cheque; the statement is the party's ledger.
      const supplier = await f.party("supplier");
      const item = await f.item();
      const bill = await ok<{ id: string; amount: number }>(
        owner,
        "POST",
        "/v1/purchases",
        {
          partyId: supplier.id,
          date: today,
          lines: [{ itemId: item.id, qty: 10, rate: 10000, gstRate: 0 }],
          charges: [],
        },
      );
      await ok(owner, "POST", "/v1/payments", {
        partyId: supplier.id,
        date: today,
        amount: 40000,
        mode: "cheque",
        ledgerId: bank.id,
        reference: "Cheque 000123",
        allocations: [{ voucherId: bill.id, amount: 40000 }],
      });
      const firm = await ok<{ fyStart: string }>(
        owner,
        "GET",
        "/v1/firms/current",
      );
      const doc = await ok<{
        sections: { rows: { cells: (string | number)[]; total?: boolean }[] }[];
      }>(owner, "POST", "/v1/reports/export", {
        report: "general-ledger",
        from: firm.fyStart,
        to: today,
        accountKey: `party:${supplier.id}`,
        includeNarration: false,
        includeZeroBalances: true,
      });
      const closing = doc.sections[0].rows.find((r) => r.total)?.cells ?? [];
      assert.equal(closing[6], -(bill.amount - 40000));
    } finally {
      await f.close();
    }
  },
);
