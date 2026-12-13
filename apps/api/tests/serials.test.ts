import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogFixture } from "./catalog-fixture";

type Line = { serials?: string[]; stockLotId?: string };
type Row = { serial: string; status: string; history: { type: string }[] };

test(
  "serials: tracked items bought and sold by serial, returns, report, export (T33)",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 180_000 },
  async () => {
    const f = await catalogFixture("serials");
    const { owner, call, ok, today } = f;
    try {
      const supplier = await f.party("supplier");
      const customer = await f.party("customer");
      const features = (version: number, payload: object) =>
        call(owner, "PUT", "/v1/settings/features", payload, {
          "if-match": String(version),
        });

      // Off: an item can't track serials, a bill can't carry them, no report.
      const refused = await call(owner, "POST", "/v1/items", {
        name: `Phone off ${f.tag}`,
        code: "",
        hsn: "",
        group: "",
        taxType: "nongst",
        gstRate: 0,
        unit: "Pcs",
        purchasePrice: 1000000,
        salePrice: 1500000,
        mrp: 0,
        reorderLevel: 0,
        openingStock: 0,
        trackSerials: true,
      });
      assert.equal(refused.statusCode, 400, refused.body);
      const report = await call(owner, "GET", "/v1/inventory/serials");
      assert.equal(report.statusCode, 409);

      assert.equal((await features(0, { serials: true })).statusCode, 200);
      const phone = await f.item({ trackSerials: true });
      const plain = await f.item();
      const purchase = (lines: object[]) =>
        call(owner, "POST", "/v1/purchases", {
          partyId: supplier.id,
          date: today,
          lines,
          charges: [],
        });
      const short = await purchase([
        {
          itemId: phone.id,
          qty: 2,
          rate: 1000000,
          gstRate: 0,
          serials: ["IMEI-1"],
        },
      ]);
      assert.equal(short.statusCode, 400, short.body);
      assert.match(short.json().error.message, /List 2 serial numbers/);
      const wrong = await purchase([
        { itemId: plain.id, qty: 1, rate: 100, gstRate: 0, serials: ["X"] },
      ]);
      assert.equal(wrong.statusCode, 400);
      const bill = await purchase([
        {
          itemId: phone.id,
          qty: 3,
          rate: 1000000,
          gstRate: 0,
          serials: ["IMEI-1", "IMEI-2", "IMEI-3"],
        },
      ]);
      assert.equal(bill.statusCode, 201, bill.body);
      assert.deepEqual(bill.json().lines[0].serials, [
        "IMEI-1",
        "IMEI-2",
        "IMEI-3",
      ]);
      const again = await purchase([
        {
          itemId: phone.id,
          qty: 1,
          rate: 1000000,
          gstRate: 0,
          serials: ["IMEI-2"],
        },
      ]);
      assert.equal(again.statusCode, 400);
      assert.match(again.json().error.message, /already in your books/);

      // Sale picks a serial; it can't be sold twice.
      const sell = (serials: string[]) =>
        call(owner, "POST", "/v1/sales/split", {
          partyId: customer.id,
          date: today,
          lines: [
            {
              itemId: phone.id,
              qty: serials.length,
              rate: 1500000,
              gstRate: 0,
              serials,
            },
          ],
          charges: [],
        });
      const sold = await sell(["IMEI-2"]);
      assert.equal(sold.statusCode, 201, sold.body);
      const sale = sold.json<{ id: string; lines: Line[] }[]>()[0];
      assert.deepEqual(sale.lines[0].serials, ["IMEI-2"]);
      const twice = await sell(["IMEI-2"]);
      assert.equal(twice.statusCode, 400);
      assert.match(twice.json().error.message, /IMEI-2 is not in stock/);

      // A credit note returns it; the report shows history and search.
      await ok(owner, "POST", "/v1/credit-notes", {
        againstId: sale.id,
        date: today,
        lines: [{ index: 0, qty: 1, serials: ["IMEI-2"] }],
        reason: "Faulty",
      });
      const rows = await ok<Row[]>(
        owner,
        "GET",
        "/v1/inventory/serials?search=imei-2",
      );
      assert.deepEqual(
        rows.map((r) => [r.serial, r.status]),
        [["IMEI-2", "in-stock"]],
      );
      assert.deepEqual(
        rows[0].history.map((h) => h.type),
        ["purchase", "sale", "credit-note"],
      );

      // Can't switch serials off while an item tracks them.
      const off = await features(1, { serials: false });
      assert.equal(off.statusCode, 409, off.body);
      assert.match(off.json().error.message, /Track serial numbers/);

      // The export carries the flag and the line serials, and restores.
      const data = await f.exported<{
        items: { id: string; trackSerials: boolean }[];
        voucherLines: { serials?: string[] | null }[];
      }>();
      assert.equal(
        data.items.find((i) => i.id === phone.id)?.trackSerials,
        true,
      );
      assert.ok(data.voucherLines.some((l) => l.serials?.includes("IMEI-3")));
      const text = (
        await ok<{ text: string }>(owner, "GET", "/v1/backup/export")
      ).text;
      const preview = await ok<{ previewId: string }>(
        owner,
        "POST",
        "/v1/backup/restore-preview",
        {
          text,
          name: `Serials copy ${f.tag}`,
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
