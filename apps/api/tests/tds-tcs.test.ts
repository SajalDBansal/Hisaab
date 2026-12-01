import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogFixture } from "./catalog-fixture";

type Section = {
  kind: "tds" | "tcs";
  section: string;
  label: string;
  rate: number;
  threshold: string;
  active: boolean;
};
type Bill = { id: string; amount: number; tcs?: { amount: number } };
type Doc = { sections: { rows: { cells: (string | number)[] }[] }[] };

test(
  "TDS receivable on receipts, TCS on sales and the tax sections master (T28, T29)",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 120_000 },
  async () => {
    const f = await catalogFixture("tdstcs", {
      gstin: "07AAAAA0000A1Z4",
      gstRegistration: "regular",
    });
    const { owner, call, ok, today } = f;
    try {
      const put = (path: string, version: number, payload: object) =>
        call(owner, "PUT", path, payload, { "if-match": String(version) });
      // The master starts with the common sections.
      const master = await ok<{ sections: Section[]; version: number }>(
        owner,
        "GET",
        "/v1/settings/tax-sections",
      );
      assert.equal(master.version, 0);
      assert.ok(master.sections.some((s) => s.section === "206C(1H)"));
      const dup = await put("/v1/settings/tax-sections", 0, {
        sections: [...master.sections, master.sections[0]],
      });
      assert.equal(dup.statusCode, 422, dup.body);
      const edited = master.sections.map((s) =>
        s.section === "206C(1)" ? { ...s, rate: 1.5 } : s,
      );
      const saved = await put("/v1/settings/tax-sections", 0, {
        sections: edited,
      });
      assert.equal(saved.statusCode, 200, saved.body);
      assert.equal(saved.json<{ version: number }>().version, 1);
      assert.equal(
        (await put("/v1/settings/tax-sections", 0, { sections: edited }))
          .statusCode,
        409,
      );

      const customer = await f.party("customer");
      const item = await f.item({
        taxType: "taxable",
        gstRate: 18,
        hsn: "7204",
        openingStock: 100,
      });
      const sale = (extra: object) =>
        call(owner, "POST", "/v1/sales", {
          partyId: customer.id,
          date: today,
          lines: [{ itemId: item.id, qty: 10, rate: 10000, gstRate: 18 }],
          charges: [],
          ...extra,
        });
      // TCS is refused while the module is off, and for an inactive section.
      const off = await sale({ tcs: { section: "206C(1)", rate: 1.5 } });
      assert.equal(off.statusCode, 409, off.body);
      assert.match(off.body, /FEATURE_OFF/);
      const on = await put("/v1/settings/features", 0, { tcs: true });
      assert.equal(on.statusCode, 200, on.body);
      const inactive = await sale({ tcs: { section: "206C(1H)", rate: 0.1 } });
      assert.equal(inactive.statusCode, 422, inactive.body);
      const withTcs = await sale({ tcs: { section: "206C(1)", rate: 1.5 } });
      assert.equal(withTcs.statusCode, 201, withTcs.body);
      const bill = withTcs.json<Bill>();
      // ₹1,000 + 18% GST = ₹1,180; TCS 1.5% = ₹17.70, rounded to ₹18.
      assert.equal(bill.tcs?.amount, 1800);
      assert.equal(bill.amount, 118000 + 1800);

      // The customer pays, keeping back TDS; the bill is settled in full.
      const receipt = await ok<{ id: string; tds?: { amount: number } }>(
        owner,
        "POST",
        "/v1/receipts",
        {
          partyId: customer.id,
          date: today,
          amount: bill.amount - 1000,
          mode: "cash",
          ledgerId: (
            await ok<{ id: string; kind: string }[]>(
              owner,
              "GET",
              "/v1/ledgers",
            )
          ).find((l) => l.kind === "cash")?.id,
          allocations: [{ voucherId: bill.id, amount: bill.amount }],
          tds: { section: "194Q", rate: 0.1, amount: 1000 },
        },
      );
      assert.equal(receipt.tds?.amount, 1000);
      const detail = await ok<{ openBills: { pending: number }[] }>(
        owner,
        "GET",
        `/v1/parties/${customer.id}`,
      );
      assert.ok(detail.openBills.every((b) => b.pending === 0));

      const firm = await ok<{ fyStart: string }>(
        owner,
        "GET",
        "/v1/firms/current",
      );
      const report = (name: string) =>
        ok<Doc>(owner, "POST", "/v1/reports/export", {
          report: name,
          from: firm.fyStart,
          to: today,
          includeNarration: false,
          includeZeroBalances: false,
        });
      const tcsRows = (await report("tcs-payable")).sections[0].rows;
      assert.deepEqual(tcsRows[0].cells.slice(5), [118000, 1800, 119800]);
      const tdsRows = (await report("tds-receivable")).sections[0].rows;
      assert.equal(tdsRows[0].cells[7], 1000);
      // GST stays on ₹1,000 taxable with ₹180 tax.
      const trial = JSON.stringify((await report("trial-balance")).sections);
      assert.ok(trial.includes("TCS Payable 206C(1)"));
      assert.ok(trial.includes("TDS Receivable 194Q"));
      const gst = JSON.stringify((await report("tax-summary")).sections);
      assert.ok(gst.includes("100000") && !gst.includes("101800"));

      // The firm export carries both.
      const data = await f.exported<{
        vouchers: { id: string; tcsAmount?: number }[];
        firmTaxSections?: { sections: Section[] } | null;
      }>();
      assert.equal(
        data.vouchers.find((v) => v.id === bill.id)?.tcsAmount,
        1800,
      );
      assert.equal(
        data.firmTaxSections?.sections.find((s) => s.section === "206C(1)")
          ?.rate,
        1.5,
      );
    } finally {
      await f.close();
    }
  },
);
