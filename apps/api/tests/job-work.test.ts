import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogFixture } from "./catalog-fixture";

type Entry = {
  id: string;
  amount: number;
  stockTransfer?: { toJobWorkerId?: string };
  production?: { stockCost: number; jobWorkerId?: string };
};

test(
  "job work: optional module, order, material out and back processed, stock with party, outstanding, export (T41)",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 180_000 },
  async () => {
    const f = await catalogFixture("jobwork");
    const { owner, call, ok, today } = f;
    try {
      const tailor = await f.party("supplier");
      const cloth = await f.item({ openingStock: 20, purchasePrice: 10000 });
      const shirt = await f.item();
      const order = {
        date: today,
        side: "out",
        partyId: tailor.id,
        lines: [{ itemId: cloth.id, qty: 10 }],
        output: [{ itemId: shirt.id, qty: 8 }],
      };
      const off = await call(
        owner,
        "POST",
        "/v1/inventory/job-work/orders",
        order,
      );
      assert.equal(off.statusCode, 409, off.body);
      assert.equal(off.json().error.code, "FEATURE_OFF");
      await ok(
        owner,
        "PUT",
        "/v1/settings/features",
        { jobWork: true },
        { "if-match": "0" },
      );

      const placed = await ok<Entry>(
        owner,
        "POST",
        "/v1/inventory/job-work/orders",
        order,
      );
      assert.equal(placed.amount, 0);
      const sent = await ok<Entry>(
        owner,
        "POST",
        "/v1/inventory/job-work/moves",
        {
          date: today,
          kind: "send",
          side: "out",
          partyId: tailor.id,
          orderId: placed.id,
          lines: [{ itemId: cloth.id, qty: 10 }],
        },
      );
      assert.equal(sent.stockTransfer?.toJobWorkerId, tailor.id);
      const stock = await ok<
        { side: string; qty: number; stockCost: number }[]
      >(owner, "GET", "/v1/inventory/job-work/stock");
      assert.deepEqual(
        stock.map((r) => [r.side, r.qty, r.stockCost]),
        [["out", 10, 100000]],
      );
      // Can't switch job work off while stock is with the tailor.
      const switchOff = await call(
        owner,
        "PUT",
        "/v1/settings/features",
        { jobWork: false },
        { "if-match": "1" },
      );
      assert.equal(switchOff.statusCode, 409, switchOff.body);

      const back = await ok<Entry>(
        owner,
        "POST",
        "/v1/inventory/job-work/moves",
        {
          date: today,
          kind: "receive",
          side: "out",
          partyId: tailor.id,
          orderId: placed.id,
          lines: [{ itemId: cloth.id, qty: 1 }],
          made: {
            itemId: shirt.id,
            qty: 8,
            components: [{ itemId: cloth.id, qty: 9 }],
          },
        },
      );
      assert.equal(back.production?.jobWorkerId, tailor.id);
      assert.equal(back.production?.stockCost, 90000);
      const tooMuch = await call(
        owner,
        "POST",
        "/v1/inventory/job-work/moves",
        {
          date: today,
          kind: "receive",
          side: "out",
          partyId: tailor.id,
          lines: [{ itemId: cloth.id, qty: 1 }],
        },
      );
      assert.equal(tooMuch.statusCode, 409, tooMuch.body);

      const orders = await ok<{ status: string }[]>(
        owner,
        "GET",
        "/v1/inventory/job-work/orders",
      );
      assert.deepEqual(
        orders.map((o) => o.status),
        ["done"],
      );
      const items = await ok<{ items: { id: string; stock: number }[] }>(
        owner,
        "GET",
        "/v1/items?limit=50",
      );
      const qty = (id: string) => items.items.find((i) => i.id === id)?.stock;
      assert.deepEqual([qty(cloth.id), qty(shirt.id)], [11, 8]);

      const data = await f.exported<{ vouchers: { jobWork?: unknown }[] }>();
      assert.equal(data.vouchers.filter((v) => v.jobWork).length, 3);
      const text = (
        await ok<{ text: string }>(owner, "GET", "/v1/backup/export")
      ).text;
      const preview = await ok<{ previewId: string }>(
        owner,
        "POST",
        "/v1/backup/restore-preview",
        { text, name: `Job work copy ${f.tag}` },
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
