import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { SAMPLE_BILL_SCAN, today, type RawBillScan } from "@repo/core";
import { aiScanLog } from "@repo/backend/db/schema/aiScans";
import { and, eq } from "drizzle-orm";
import type { BillReader } from "../src/modules/ai/billReader";
import { AI_SCANS_PER_DAY } from "../src/modules/ai/ai.routes";
import { catalogFixture } from "./catalog-fixture";

type Review = {
  supplier: { partyId?: string; matchedBy?: string };
  lines: { itemId?: string; rate: number; suggestions: string[] }[];
  totals: { printed: number | null; computed: number };
  warnings: { field: string; message: string }[];
};
type Result = { review: Review; replay: boolean; usage: { usedToday: number } };

// The model is never called: each "photo" says which canned answer to give.
const answers: Record<number, unknown> = {
  1: SAMPLE_BILL_SCAN,
  2: { ...SAMPLE_BILL_SCAN, supplierGstin: "09CCCCC2222C1Z7" },
  3: { ...SAMPLE_BILL_SCAN, total: 12000 },
  4: { ...SAMPLE_BILL_SCAN, lines: "not a list" },
  5: { isBill: true, supplierName: "<script>", eval: "process.exit()" },
};
const jpeg = (scenario: number, salt = "") =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, scenario]),
    Buffer.from(`fixture-${salt}-${randomUUID()}`),
  ]);
const fixed = { 1: jpeg(1) };

test(
  "AI bill scanning: feature switch, fake Claude, checks, replay and daily limit (T69)",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 180_000 },
  async () => {
    let calls = 0;
    const reader: BillReader = async ({ data }) => {
      calls++;
      const scenario = Buffer.from(data, "base64")[4] ?? 0;
      return {
        output: answers[scenario] as RawBillScan,
        model: "fake-model",
        inputTokens: 1500,
        outputTokens: 700,
      };
    };
    const f = await catalogFixture("aiscan", {}, { billReader: reader });
    const { owner, call, ok } = f;
    const scan = (file: Buffer, contentType = "image/jpeg") =>
      call(owner, "POST", "/v1/ai/scan-bill", {
        contentType,
        data: file.toString("base64"),
      });
    try {
      // Off by default: the app hides the button, the API refuses.
      const status = await ok<{ featureOn: boolean; configured: boolean }>(
        owner,
        "GET",
        "/v1/ai/scan-bill",
      );
      assert.equal(status.featureOn, false);
      assert.equal(status.configured, true);
      const off = await scan(fixed[1]);
      assert.equal(off.statusCode, 409, off.body);
      assert.equal(off.json().error.code, "FEATURE_OFF");
      assert.equal(calls, 0);
      await ok(
        owner,
        "PUT",
        "/v1/settings/features",
        { aiScan: true },
        { "if-match": "0" },
      );

      const supplier = await f.party("supplier", {
        name: "Agra Steel Traders",
        stateCode: "09",
        gstin: "09CCCCC2222C1Z6",
      });
      const oil = await f.item({
        name: "Fortune Mustard Oil 1 L",
        code: "FMO-1L",
        hsn: "1514",
        taxType: "taxable",
        gstRate: 5,
        unit: "Nos",
      });
      const bulb = await f.item({
        name: "Philips LED Bulb 9W",
        hsn: "8539",
        taxType: "taxable",
        gstRate: 18,
        unit: "Nos",
      });

      // The file's bytes decide its type, not what the app says.
      const lying = await scan(fixed[1], "image/png");
      assert.equal(lying.statusCode, 415, lying.body);
      const junk = await scan(Buffer.from("MZ this is not an image at all"));
      assert.equal(junk.statusCode, 415, junk.body);
      assert.equal(calls, 0);

      // A good bill: supplier by GSTIN, items by code and name, the unknown one flagged.
      const good = await scan(fixed[1]);
      assert.equal(good.statusCode, 200, good.body);
      const first = good.json<Result>();
      assert.equal(first.replay, false);
      assert.equal(first.review.supplier.partyId, supplier.id);
      assert.deepEqual(
        first.review.lines.map((l) => l.itemId),
        [oil.id, bulb.id, undefined],
      );
      assert.equal(first.review.lines[0]?.rate, 16000);
      assert.equal(first.review.totals.printed, first.review.totals.computed);
      assert.ok(
        first.review.warnings.some((w) => w.field === "lines.2.itemId"),
      );
      assert.equal(first.usage.usedToday, 1);
      assert.equal(calls, 1);
      assert.doesNotMatch(good.body, /sk-ant|api[_-]?key/i);

      // The same file again is answered from the log: no second call, no second charge.
      const again = await scan(fixed[1]);
      assert.equal(again.statusCode, 200, again.body);
      assert.equal(again.json<Result>().replay, true);
      assert.equal(again.json<Result>().usage.usedToday, 1);
      assert.equal(calls, 1);

      // A GSTIN that fails its check character is flagged.
      const badGstin = (await scan(jpeg(2))).json<Result>();
      assert.ok(
        badGstin.review.warnings.some((w) => w.field === "supplier.gstin"),
      );
      // Totals that don't add up are flagged, not fixed.
      const badTotal = (await scan(jpeg(3))).json<Result>();
      assert.equal(badTotal.review.totals.printed, 1_200_000);
      assert.notEqual(badTotal.review.totals.computed, 1_200_000);
      assert.ok(badTotal.review.warnings.some((w) => w.field === "totals"));

      // An answer that isn't the agreed shape is refused, and logged as failed.
      for (const scenario of [4, 5]) {
        const bad = await scan(jpeg(scenario));
        assert.equal(bad.statusCode, 502, bad.body);
        assert.equal(bad.json().error.code, "AI_SCAN_UNREADABLE");
      }
      const rows = await f.db
        .select()
        .from(aiScanLog)
        .where(eq(aiScanLog.firmId, f.firmId()));
      assert.equal(rows.length, 5);
      assert.equal(rows.filter((r) => r.status === "failed").length, 2);
      assert.ok(rows.every((r) => r.inputTokens === 1500 && r.day === today()));
      assert.ok(rows.every((r) => r.contentHash.length === 64));

      const usage = await ok<{
        usedToday: number;
        month: { scans: number; inputTokens: number };
      }>(owner, "GET", "/v1/ai/scan-bill");
      assert.equal(usage.usedToday, 5);
      assert.equal(usage.month.inputTokens, 5 * 1500);

      // The daily limit: a new file is refused, a replay still works.
      await f.db.insert(aiScanLog).values(
        Array.from({ length: AI_SCANS_PER_DAY - 5 }, () => ({
          id: randomUUID(),
          firmId: f.firmId(),
          userId: owner.id,
          day: today(),
          contentHash: randomUUID(),
          model: "fake-model",
          status: "ok" as const,
        })),
      );
      const limited = await scan(jpeg(1, "new"));
      assert.equal(limited.statusCode, 429, limited.body);
      assert.equal(limited.json().error.code, "AI_SCAN_LIMIT");
      assert.equal((await scan(fixed[1])).json<Result>().replay, true);
      assert.equal(calls, 5);

      // Switched off again: refused even for a file seen before.
      await ok(
        owner,
        "PUT",
        "/v1/settings/features",
        { aiScan: false },
        { "if-match": "1" },
      );
      assert.equal((await scan(fixed[1])).statusCode, 409);
      const left = await f.db
        .select()
        .from(aiScanLog)
        .where(
          and(
            eq(aiScanLog.firmId, f.firmId()),
            eq(aiScanLog.status, "pending"),
          ),
        );
      assert.equal(left.length, 0);
    } finally {
      await f.close();
    }
  },
);
