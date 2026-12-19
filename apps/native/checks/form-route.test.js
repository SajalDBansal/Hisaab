import assert from "node:assert/strict";
import { test } from "node:test";
import { isFormRoute } from "../src/navigation.ts";

test("forms are held offline, reading screens are not", () => {
  for (const path of [
    "/sale/new",
    "/party/edit/abc",
    "/item/variants/1",
    "/journal/financing",
    "/settlements/interest?loan=1",
    "/inventory/job-work-entry",
  ]) {
    assert.equal(isFormRoute(path), true, path);
  }
  for (const path of [
    "/",
    "/voucher/1",
    "/party/abc",
    "/inventory/bom",
    "/settings/firm",
    "/reports/news",
    "/newsletter",
  ]) {
    assert.equal(isFormRoute(path), false, path);
  }
});
