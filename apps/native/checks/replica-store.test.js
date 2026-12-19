import assert from "node:assert/strict";
import { test } from "node:test";
import { Database } from "bun:sqlite";
import { createReplica, setReplicaBooks, replicaChecksum } from "@repo/core";
import { sqlReplicaStore } from "../src/replica/sqlStore.ts";

/** bun:sqlite behind the few expo-sqlite methods the store uses. */
function bunConnection(db) {
  const conn = {
    async execAsync(source) {
      db.exec(source);
    },
    async runAsync(source, ...params) {
      return db.query(source).run(...params);
    },
    async getAllAsync(source, ...params) {
      return db.query(source).all(...params);
    },
    async withTransactionAsync(task) {
      db.exec("BEGIN");
      try {
        await task();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return conn;
}

const tables = {
  firm: {
    id: "f",
    name: "F",
    city: "",
    state: "",
    stateCode: "09",
    gstin: "",
    gstRegistration: "unregistered",
    fyStart: "2026-04-01",
  },
  accounts: [],
  ledgers: [{ id: "cash", name: "Cash", kind: "cash", openingBalance: 0 }],
  openingAccounts: [],
  invoiceSettings: {
    template: "simple",
    terms: "",
    showBankDetails: false,
    bankLedgerId: "",
    prefixes: {},
    billOfSupplyPrefix: "BS",
  },
  units: [],
  reminders: {
    enabled: false,
    daysBefore: 3,
    onDueDate: true,
    repeatEvery: 7,
    minAmount: 0,
  },
};
const party = (id, name) => ({
  id,
  name,
  type: "customer",
  phone: "",
  city: "",
  stateCode: "09",
  creditDays: 0,
  creditLimit: 0,
  openingBalance: 0,
  openingDate: "2026-04-01",
});

/** A tiny server: rows by id, a change log, and the head with its checksum. */
function fakeServer() {
  const parties = new Map([
    ["p1", party("p1", "Asha")],
    ["p2", party("p2", "Bina")],
  ]);
  const log = [];
  let seq = 0;
  return {
    parties,
    change(id, row) {
      if (row) parties.set(id, row);
      else parties.delete(id);
      log.push({ seq: ++seq, id });
    },
    async get(path) {
      const url = new URL(path, "http://x");
      if (url.pathname === "/v1/replica/head")
        return {
          seq,
          tables,
          counts: { parties: parties.size, items: 0, vouchers: 0 },
          checksum: {
            parties: replicaChecksum(parties.values()),
            items: 0,
            vouchers: 0,
          },
        };
      if (url.pathname === "/v1/replica/rows")
        return {
          rows:
            url.searchParams.get("kind") === "parties"
              ? [...parties.values()]
              : [],
          next: null,
        };
      if (url.pathname === "/v1/replica/changes") {
        const since = Number(url.searchParams.get("since"));
        const ids = [
          ...new Set(log.filter((l) => l.seq > since).map((l) => l.id)),
        ];
        return {
          seq,
          reset: false,
          more: false,
          tables,
          changes: {
            parties: {
              upsert: ids
                .filter((id) => parties.has(id))
                .map((id) => parties.get(id)),
              remove: ids.filter((id) => !parties.has(id)),
            },
            items: { upsert: [], remove: [] },
            vouchers: { upsert: [], remove: [] },
          },
        };
      }
      throw new Error("unexpected " + path);
    },
  };
}

test("the phone keeps the books in SQLite and syncs only what changed", async () => {
  const file = new Database(":memory:");
  const store = sqlReplicaStore(async () => bunConnection(file));
  const server = fakeServer();
  const states = [];
  const phone = createReplica({
    firmId: "f",
    storeKey: "u:f",
    store,
    get: server.get,
    onState: (s) => states.push(s.phase),
  });
  assert.equal(await phone.open(), false);
  await phone.sync();
  assert.ok(states.includes("downloading"));
  assert.deepEqual(
    phone
      .books()
      .parties.map((p) => p.name)
      .sort(),
    ["Asha", "Bina"],
  );

  server.change("p1", { ...party("p1", "Asha Rani") });
  server.change("p2", null);
  server.change("p3", party("p3", "Chand"));
  await phone.sync();
  assert.deepEqual(
    phone
      .books()
      .parties.map((p) => p.name)
      .sort(),
    ["Asha Rani", "Chand"],
  );

  // A restart reads SQLite: same books, no download.
  const reopened = createReplica({
    firmId: "f",
    storeKey: "u:f",
    store,
    get: async () => assert.fail("no network needed"),
  });
  assert.equal(await reopened.open(), true);
  assert.deepEqual(
    reopened
      .books()
      .parties.map((p) => p.name)
      .sort(),
    ["Asha Rani", "Chand"],
  );
  assert.equal(
    file
      .query("SELECT count(*) AS n FROM replica_rows WHERE owner = 'u:f'")
      .get().n,
    2,
  );
});

test("a restart keeps the books; a restored server makes them download again", async () => {
  const file = new Database(":memory:");
  const store = sqlReplicaStore(async () => bunConnection(file));
  const server = fakeServer();
  for (let i = 0; i < 250; i++) server.change(`q${i}`, party(`q${i}`, `Q${i}`));
  let epoch = "one";
  const start = async () => {
    const asked = [];
    const phone = createReplica({
      firmId: "f",
      storeKey: "u:f",
      store,
      get: (path) => (asked.push(path), server.get(path)),
      epoch: () => epoch,
    });
    // A sync can be asked for before the saved copy is read.
    await Promise.all([phone.open(), phone.sync()]);
    assert.equal(phone.books().parties.length, server.parties.size);
    return asked.some((path) => path.startsWith("/v1/replica/rows"));
  };
  assert.equal(await start(), true);
  assert.equal(await start(), false);
  // Same cursor, other books: only the recovery point tells them apart.
  server.parties.delete("p1");
  epoch = "two";
  assert.equal(await start(), true);
  assert.equal(await start(), false);
});

test("a failed write leaves the saved books and cursor as they were", async () => {
  const file = new Database(":memory:");
  const store = sqlReplicaStore(async () => bunConnection(file));
  const meta = { schema: 1, firmId: "f", seq: 1, tables, syncedAt: "t" };
  await store.write("u:f", {
    meta,
    upserts: [{ kind: "parties", id: "p1", json: '{"id":"p1"}' }],
    removes: [],
  });
  // The second row breaks a NOT NULL rule mid-transaction.
  await assert.rejects(
    store.write("u:f", {
      meta: { ...meta, seq: 2 },
      upserts: [
        { kind: "parties", id: "p2", json: '{"id":"p2"}' },
        { kind: "parties", id: "p3", json: null },
      ],
      removes: [],
    }),
  );
  const saved = await store.read("u:f");
  assert.equal(saved.meta.seq, 1);
  assert.deepEqual(
    saved.rows.map((r) => r.json),
    ['{"id":"p1"}'],
  );
  await store.clear();
  assert.equal((await store.read("u:f")).meta, null);
});

test("saves, reads and sign-out's wipe started together run one after another", async () => {
  const store = sqlReplicaStore(async () =>
    bunConnection(new Database(":memory:")),
  );
  const batch = (id) => ({
    meta: { id },
    upserts: ["1", "2"].map((n) => ({ kind: "party", id: id + n, json: "{}" })),
    removes: [],
  });
  // Two transactions at once on one connection would throw, or mix their rows.
  const [, , between, , after] = await Promise.all([
    store.write("u:f", batch("a")),
    store.write("u:f", batch("b")),
    store.read("u:f"),
    store.clear(),
    store.read("u:f"),
  ]);
  assert.equal(between.rows.length, 4);
  assert.deepEqual(between.meta, { id: "b" });
  assert.deepEqual(after, { meta: null, rows: [] });
});

test("offline, reads come from the phone's books and every save is refused", async () => {
  const { localServices } = await import("../src/replica/localServices.ts");
  const server = fakeServer();
  const phone = createReplica({
    firmId: "f",
    store: sqlReplicaStore(async () => bunConnection(new Database(":memory:"))),
    get: server.get,
  });
  await phone.sync();
  setReplicaBooks(phone.books());
  try {
    const services = localServices("owner");
    const firm = await services.firmService.getCurrent();
    assert.equal(firm.role, "owner");
    assert.ok(firm.permissions.includes("reports"));
    const rows = await services.partyService.list("customer");
    assert.deepEqual(rows.map((r) => r.party.name).sort(), ["Asha", "Bina"]);
    await assert.rejects(
      services.partyService.create({ name: "X" }),
      /need to be online/,
    );
    await assert.rejects(
      services.voucherService.createSale({}),
      /need to be online/,
    );
    await assert.rejects(
      services.voucherService.cancel("v", "r"),
      /need to be online/,
    );
    // Reads whose names start like a write verb still read.
    const moves = await services.itemService.movementPage("none", {});
    assert.deepEqual(moves.items, []);
    await assert.rejects(
      services.bookControlService.get(),
      /needs a connection/,
    );
  } finally {
    setReplicaBooks(null);
  }
});

test("online, book screens read the phone; saves wait for the gate and the phone catches up before they return", async () => {
  const { phoneFirstServices } =
    await import("../src/replica/localServices.ts");
  const server = fakeServer();
  const phone = createReplica({
    firmId: "f",
    store: sqlReplicaStore(async () => bunConnection(new Database(":memory:"))),
    get: server.get,
  });
  await phone.sync();
  // Installed as a getter: later syncs show without reinstalling.
  setReplicaBooks(() => phone.books());
  const order = [];
  let offline = false;
  const gate = {
    ready: async () => {
      order.push("ready");
      if (offline) throw new Error("You're offline. You need to be online.");
    },
    saved: async () => {
      order.push("saved");
      await phone.sync();
    },
  };
  const remote = {
    partyService: {
      list: async () => assert.fail("party lists read the phone"),
      create: async (input) => {
        order.push("create");
        server.change("p9", party("p9", input.name));
        return { id: "p9" };
      },
    },
    documentService: { list: async () => "from the server" },
  };
  try {
    const services = phoneFirstServices(remote, "owner", gate, () =>
      phone.books(),
    );
    // Worked out once, until the books change.
    assert.equal(
      await services.partyService.list("customer"),
      await services.partyService.list("customer"),
    );
    assert.deepEqual(await services.partyService.list("supplier"), []);
    const names = async () =>
      (await services.partyService.list("customer"))
        .map((r) => r.party.name)
        .sort();
    assert.deepEqual(await names(), ["Asha", "Bina"]);
    // Not on the phone: still asked of the server.
    assert.equal(await services.documentService.list(), "from the server");

    // The new party is on the phone by the time the save returns.
    await services.partyService.create({ name: "Dev" });
    assert.deepEqual(order, ["ready", "create", "saved"]);
    assert.deepEqual(await names(), ["Asha", "Bina", "Dev"]);

    // A closed gate stops the save before it reaches the server.
    offline = true;
    order.length = 0;
    await assert.rejects(
      services.partyService.create({ name: "Ela" }),
      /need to be online/,
    );
    assert.deepEqual(order, ["ready"]);
  } finally {
    setReplicaBooks(null);
  }
});
