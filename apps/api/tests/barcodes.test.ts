import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogFixture } from "./catalog-fixture";

type Item = { id: string; version: number; barcode?: string; name: string };

test(
  "barcodes: optional module, unique per firm, EAN-13 check digit, kept when not sent, search, export (T34)",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 180_000 },
  async () => {
    const f = await catalogFixture("barcodes");
    const { owner, call, ok } = f;
    const base = {
      code: "",
      hsn: "",
      group: "",
      taxType: "nongst",
      gstRate: 0,
      unit: "Pcs",
      purchasePrice: 10000,
      salePrice: 15000,
      mrp: 0,
      reorderLevel: 0,
      openingStock: 0,
    };
    try {
      const off = await call(owner, "POST", "/v1/items", {
        ...base,
        name: "Tea",
        barcode: "4006381333931",
      });
      assert.equal(off.statusCode, 409, off.body);
      assert.equal(off.json().error.code, "FEATURE_OFF");
      await ok(
        owner,
        "PUT",
        "/v1/settings/features",
        { barcodes: true },
        { "if-match": "0" },
      );
      const tea = await ok<Item>(owner, "POST", "/v1/items", {
        ...base,
        name: "Tea",
        barcode: " 4006381333931 ",
      });
      assert.equal(tea.barcode, "4006381333931");
      const twice = await call(owner, "POST", "/v1/items", {
        ...base,
        name: "Coffee",
        barcode: "4006381333931",
      });
      assert.equal(twice.statusCode, 400, twice.body);
      assert.match(twice.body, /another item/);
      const wrong = await call(owner, "POST", "/v1/items", {
        ...base,
        name: "Coffee",
        barcode: "4006381333932",
      });
      assert.equal(wrong.statusCode, 400, wrong.body);
      assert.match(wrong.body, /check/);
      await ok(owner, "POST", "/v1/items", {
        ...base,
        name: "Coffee",
        barcode: "COF-250",
      });

      // An edit that doesn't send the barcode (module off in the app) keeps it.
      const kept = await ok<Item>(
        owner,
        "PUT",
        `/v1/items/${tea.id}`,
        { ...base, name: "Tea leaf" },
        { "if-match": String(tea.version) },
      );
      assert.equal(kept.barcode, "4006381333931");
      const found = await ok<{ items: Item[] }>(
        owner,
        "GET",
        "/v1/items?search=4006381333931",
      );
      assert.deepEqual(
        found.items.map((i) => i.name),
        ["Tea leaf"],
      );
      const data = await f.exported<{ items: { barcode?: string | null }[] }>();
      assert.deepEqual(data.items.map((i) => i.barcode).sort(), [
        "4006381333931",
        "COF-250",
      ]);
    } finally {
      await f.close();
    }
  },
);
