import assert from "node:assert/strict";
import { test } from "node:test";
import { createOfflineAccess } from "../src/data/offlineAccess.ts";
import { storedFile } from "../src/data/storedFile.ts";

const file = (size) => ({ exists: size !== null, size: size ?? 0 });

test("an empty published file falls back to its staged copy", () => {
  const [good, empty, missing] = [file(40), file(0), file(null)];
  assert.equal(storedFile(good, empty), good);
  assert.equal(storedFile(empty, good), good);
  assert.equal(storedFile(missing, good), good);
  assert.equal(storedFile(empty, missing), null);
});

test("an unreadable saved firm list never blocks an online sign-in", async () => {
  let saved;
  const access = createOfflineAccess({
    get: async () => {
      if (!saved) throw new Error("Invalid SealedData config");
      return saved;
    },
    set: async (_key, value) => void (saved = value),
    remove: async () => undefined,
    lock: async (_key, work) => work(),
  });
  await assert.rejects(access.restore("user"));
  await access.save("user", []);
  assert.deepEqual(await access.restore("user"), []);
});
