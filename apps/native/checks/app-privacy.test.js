import assert from "node:assert/strict";
import { test } from "node:test";
import { createAppPrivacy } from "../src/auth/appPrivacy.ts";

function fixture(timeout = null) {
  const seen = { hidden: false, locked: false };
  let now = 0;
  const privacy = createAppPrivacy({
    now: () => now,
    isLocked: () => seen.locked,
    identity: () => "user",
    canRefresh: () => true,
    readTimeout: () =>
      new Promise((resolve) => setTimeout(() => resolve(timeout), 5)),
    conceal: (value) => (seen.hidden = value),
    lock: () => (seen.locked = true),
    fail: () => assert.fail("the timeout was read"),
    refresh: async () => undefined,
  });
  return { seen, privacy, pass: (ms) => (now += ms) };
}

test("a repeated 'active' never leaves the app covered", async () => {
  const { seen, privacy } = fixture();
  await privacy.change("background");
  assert.equal(seen.hidden, true);
  await Promise.all([privacy.change("active"), privacy.change("active")]);
  assert.equal(seen.hidden, false);
});

test("leaving again before the app is uncovered keeps it covered, and still asks for the PIN", async () => {
  const { seen, privacy, pass } = fixture(60_000);
  await privacy.change("background");
  pass(60_000);
  const back = privacy.change("active");
  await privacy.change("inactive");
  await back;
  assert.equal(seen.hidden, true);
  assert.equal(seen.locked, false);
  await privacy.change("active");
  assert.equal(seen.hidden, false);
  assert.equal(seen.locked, true);
});
