import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogFixture } from "./catalog-fixture";

type Bom = { id: string; version: number; itemId: string };
type Made = {
  id: string;
  type: string;
  amount: number;
  production: { stockCost: number; qty: number; components: unknown[] };
};

test(
  "manufacturing: optional module, BOMs, production at FIFO cost, register, cost sheet, cancel, export (T40)",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 180_000 },
  async () => {
    const f = await catalogFixture("manufacturing");
    const { owner, call, ok, today } = f;
    try {
      const supplier = await f.party("supplier");
      const customer = await f.party("customer");
      const table = await f.item();
      const leg = await f.item({ openingStock: 10, purchasePrice: 1000 });
      const top = await f.item({ openingStock: 4, purchasePrice: 5000 });
      await ok(owner, "POST", "/v1/purchases", {
        partyId: supplier.id,
        date: today,
        lines: [{ itemId: leg.id, qty: 10, rate: 1200, gstRate: 0 }],
        charges: [],
      });
      const bomInput = {
        itemId: table.id,
        outputQty: 1,
        components: [
          { itemId: leg.id, qty: 4 },
          { itemId: top.id, qty: 1 },
        ],
        active: true,
      };

      // Off: no BOMs, no production.
      const refused = await call(owner, "POST", "/v1/inventory/boms", bomInput);
      assert.equal(refused.statusCode, 409, refused.body);
      assert.equal(refused.json().error.code, "FEATURE_OFF");
      const offMake = await call(owner, "POST", "/v1/inventory/productions", {
        date: today,
        itemId: table.id,
        qty: 1,
        components: [{ itemId: leg.id, qty: 1 }],
      });
      assert.equal(offMake.json().error.code, "FEATURE_OFF");
      await ok(
        owner,
        "PUT",
        "/v1/settings/features",
        { manufacturing: true },
        { "if-match": "0" },
      );

      const bom = await ok<Bom>(owner, "POST", "/v1/inventory/boms", bomInput);
      const twice = await call(owner, "POST", "/v1/inventory/boms", bomInput);
      assert.equal(twice.statusCode, 409, twice.body);
      assert.match(twice.json().error.message, /already has/);
      const stale = await call(
        owner,
        "PUT",
        `/v1/inventory/boms/${bom.id}`,
        bomInput,
        { "if-match": "7" },
      );
      assert.equal(stale.statusCode, 409);
      await ok(owner, "PUT", `/v1/inventory/boms/${bom.id}`, bomInput, {
        "if-match": String(bom.version),
      });

      const sheet = await ok<{ unitCost: number; stockCost: number }>(
        owner,
        "GET",
        `/v1/inventory/boms/${bom.id}/cost`,
      );
      assert.equal(sheet.unitCost, 4 * 1000 + 5000);

      // Production by the BOM: 12 legs FIFO (10 at ₹10, 2 at ₹12), 3 tops.
      const made = await ok<Made>(owner, "POST", "/v1/inventory/productions", {
        date: today,
        itemId: table.id,
        qty: 3,
      });
      assert.equal(made.type, "journal");
      assert.equal(made.amount, 0);
      assert.equal(made.production.stockCost, 10 * 1000 + 2 * 1200 + 3 * 5000);
      const short = await call(owner, "POST", "/v1/inventory/productions", {
        date: today,
        itemId: table.id,
        qty: 2,
      });
      assert.equal(short.statusCode, 409, short.body);
      assert.match(short.json().error.message, /Only 1 Pcs/);

      const items = await ok<{ items: { id: string; stock: number }[] }>(
        owner,
        "GET",
        "/v1/items?limit=50",
      );
      const stock = (id: string) => items.items.find((i) => i.id === id)?.stock;
      assert.deepEqual(
        [stock(table.id), stock(leg.id), stock(top.id)],
        [3, 8, 1],
      );
      const register = await ok<{ qty: number; stockCost: number }[]>(
        owner,
        "GET",
        "/v1/inventory/productions",
      );
      assert.deepEqual(
        register.map((r) => [r.qty, r.stockCost]),
        [[3, 27400]],
      );

      // A sale takes the produced lot at its rolled-up cost; cancelling the production waits.
      const [sale] = await ok<{ id: string; lines: { stockCost: number }[] }[]>(
        owner,
        "POST",
        "/v1/sales/split",
        {
          partyId: customer.id,
          date: today,
          lines: [{ itemId: table.id, qty: 1, rate: 50000, gstRate: 0 }],
          charges: [],
        },
      );
      assert.equal(sale.lines[0].stockCost, Math.round(27400 / 3));
      const blocked = await call(
        owner,
        "POST",
        `/v1/vouchers/${made.id}/cancel`,
        { reason: "Wrong" },
        { "if-match": "1" },
      );
      assert.equal(blocked.statusCode, 409, blocked.body);
      assert.match(blocked.json().error.message, /already used/);

      // The export carries BOMs and production; it restores.
      const data = await f.exported<{
        boms: { itemId: string }[];
        vouchers: { production?: unknown }[];
      }>();
      assert.deepEqual(
        data.boms.map((b) => b.itemId),
        [table.id],
      );
      assert.ok(data.vouchers.some((v) => v.production));
      const text = (
        await ok<{ text: string }>(owner, "GET", "/v1/backup/export")
      ).text;
      const preview = await ok<{ previewId: string }>(
        owner,
        "POST",
        "/v1/backup/restore-preview",
        { text, name: `Manufacturing copy ${f.tag}` },
      );
      const restored = await call(owner, "POST", "/v1/backup/restore", {
        text,
        previewId: preview.previewId,
        confirmNewFirm: true,
        acknowledgeMissingAttachments: true,
      });
      assert.ok(restored.statusCode < 300, restored.body);

      await ok(
        owner,
        "POST",
        `/v1/vouchers/${sale.id}/cancel`,
        {
          reason: "Wrong",
        },
        { "if-match": "1" },
      );
      await ok(
        owner,
        "POST",
        `/v1/vouchers/${made.id}/cancel`,
        {
          reason: "Wrong",
        },
        { "if-match": "1" },
      );
    } finally {
      await f.close();
    }
  },
);
