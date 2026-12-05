import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogFixture } from "./catalog-fixture";

type Godown = { id: string; name: string; active: boolean; version: number };
type StockRow = {
  godownId: string;
  itemId: string;
  qty: number;
  value: number;
  low: boolean;
  minimum?: number;
};
type Line = { godownId?: string; stockLotId?: string; stockCost?: number };

test(
  "godowns: optional module, purchases into a godown, transfers at cost, godown stock, export (T32)",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 180_000 },
  async () => {
    const f = await catalogFixture("godowns");
    const { owner, call, ok, today } = f;
    try {
      const supplier = await f.party("supplier");
      const customer = await f.party("customer");
      const item = await f.item({ reorderLevel: 0 });
      const features = (version: number, payload: object) =>
        call(owner, "PUT", "/v1/settings/features", payload, {
          "if-match": String(version),
        });

      // Off: no godown can be made and a bill naming one is refused.
      const refused = await call(owner, "POST", "/v1/inventory/godowns", {
        name: "East",
        active: true,
      });
      assert.equal(refused.statusCode, 409, refused.body);
      assert.equal(refused.json().error.code, "FEATURE_OFF");
      assert.deepEqual(await ok(owner, "GET", "/v1/inventory/godowns"), []);
      await ok(owner, "POST", "/v1/purchases", {
        partyId: supplier.id,
        date: today,
        lines: [{ itemId: item.id, qty: 4, rate: 10000, gstRate: 0 }],
        charges: [],
      });

      assert.equal((await features(0, { godowns: true })).statusCode, 200);
      const east = await ok<Godown>(owner, "POST", "/v1/inventory/godowns", {
        name: "East",
        address: "Shop 2",
        active: true,
      });
      const dup = await call(owner, "POST", "/v1/inventory/godowns", {
        name: "east",
        active: true,
      });
      assert.equal(dup.statusCode, 409, dup.body);
      const main = await call(owner, "POST", "/v1/inventory/godowns", {
        name: "Main godown",
        active: true,
      });
      assert.equal(main.statusCode, 409, main.body);

      // Bought into East; sold from East, oldest first within it.
      const bill = await ok<{ lines: Line[] }>(owner, "POST", "/v1/purchases", {
        partyId: supplier.id,
        date: today,
        lines: [
          {
            itemId: item.id,
            qty: 10,
            rate: 12000,
            gstRate: 0,
            godownId: east.id,
          },
        ],
        charges: [],
      });
      assert.equal(bill.lines[0].godownId, east.id);
      const short = await call(owner, "POST", "/v1/sales/split", {
        partyId: customer.id,
        date: today,
        lines: [{ itemId: item.id, qty: 5, rate: 15000, gstRate: 0 }],
        charges: [],
      });
      assert.equal(short.statusCode, 400, short.body);
      assert.match(short.json().error.message, /Only 4 units/);
      const [sale] = await ok<{ lines: Line[] }[]>(
        owner,
        "POST",
        "/v1/sales/split",
        {
          partyId: customer.id,
          date: today,
          lines: [
            {
              itemId: item.id,
              qty: 3,
              rate: 15000,
              gstRate: 0,
              godownId: east.id,
            },
          ],
          charges: [],
        },
      );
      assert.equal(sale.lines[0].godownId, east.id);
      assert.equal(sale.lines[0].stockCost, 36000);

      // Move 2 of the main godown's stock to East at cost; no postings.
      const transfer = await ok<{
        type: string;
        amount: number;
        stockTransfer: { lines: { qty: number }[] };
      }>(owner, "POST", "/v1/inventory/transfers", {
        date: today,
        fromGodownId: "main",
        toGodownId: east.id,
        lines: [{ itemId: item.id, qty: 2 }],
        reason: "Restock",
      });
      assert.equal(transfer.type, "journal");
      assert.equal(transfer.amount, 0);
      assert.deepEqual(
        transfer.stockTransfer.lines.map((l) => l.qty),
        [2],
      );
      const tooMany = await call(owner, "POST", "/v1/inventory/transfers", {
        date: today,
        toGodownId: east.id,
        lines: [{ itemId: item.id, qty: 3 }],
      });
      assert.equal(tooMany.statusCode, 409, tooMany.body);
      assert.match(tooMany.json().error.message, /Only 2/);
      const transfers = await ok<{ from: string; to: string }[]>(
        owner,
        "GET",
        "/v1/inventory/transfers",
      );
      assert.deepEqual(
        transfers.map((t) => [t.from, t.to]),
        [["Main godown", "East"]],
      );

      // Per-godown minimum on the item; stock and value per godown.
      const levelled = await f.item({ godownLevels: { [east.id]: 5 } });
      const stock = await ok<StockRow[]>(
        owner,
        "GET",
        "/v1/inventory/godown-stock",
      );
      const row = (key: string) =>
        stock.find((r) => r.godownId === key && r.itemId === item.id);
      assert.deepEqual([row("main")?.qty, row("main")?.value], [2, 20000]);
      assert.deepEqual([row(east.id)?.qty, row(east.id)?.value], [9, 104000]);
      const low = stock.find((r) => r.itemId === levelled.id);
      assert.deepEqual(
        [low?.godownId, low?.qty, low?.minimum, low?.low],
        [east.id, 0, 5, true],
      );

      // Can't switch off while East holds stock.
      const off = await features(1, { godowns: false });
      assert.equal(off.statusCode, 409, off.body);
      assert.match(off.json().error.message, /East still holds 9/);

      // Switched-off godowns take no stock; renaming keeps the version check.
      const stale = await call(
        owner,
        "PUT",
        `/v1/inventory/godowns/${east.id}`,
        { name: "East", active: false },
        { "if-match": "9" },
      );
      assert.equal(stale.statusCode, 409);
      const closed = await ok<Godown>(
        owner,
        "PUT",
        `/v1/inventory/godowns/${east.id}`,
        { name: "East", active: false },
        { "if-match": String(east.version) },
      );
      assert.equal(closed.active, false);
      const intoClosed = await call(owner, "POST", "/v1/purchases", {
        partyId: supplier.id,
        date: today,
        lines: [
          {
            itemId: item.id,
            qty: 1,
            rate: 12000,
            gstRate: 0,
            godownId: east.id,
          },
        ],
        charges: [],
      });
      assert.equal(intoClosed.statusCode, 400, intoClosed.body);
      assert.match(intoClosed.json().error.message, /switched off/);

      // The export carries godowns, line godowns and the transfer; it restores.
      const data = await f.exported<{
        godowns: { id: string; name: string }[];
        voucherLines: { godownId?: string | null }[];
        vouchers: { stockTransfer?: unknown }[];
      }>();
      assert.deepEqual(
        data.godowns.map((g) => g.name),
        ["East"],
      );
      assert.ok(data.voucherLines.some((l) => l.godownId === east.id));
      assert.ok(data.vouchers.some((v) => v.stockTransfer));
      const text = (
        await ok<{ text: string }>(owner, "GET", "/v1/backup/export")
      ).text;
      const preview = await ok<{ previewId: string }>(
        owner,
        "POST",
        "/v1/backup/restore-preview",
        {
          text,
          name: `Godowns copy ${f.tag}`,
        },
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
