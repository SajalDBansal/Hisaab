import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  DEVELOPMENT_RECOVERY_EPOCH,
  RECOVERY_EPOCH_HEADER,
  newRequestId,
} from "@repo/contracts";
import { createDb } from "@repo/backend/db/client";
import { buildApp } from "../src/app";
import { memorySender } from "../src/lib/email";
import { fakeStorage } from "../src/lib/storage";

type Batch = {
  id: string;
  createdCount: number;
  failedCount: number;
  skippedCount: number;
  rows: {
    key: string;
    rows: number[];
    status: string;
    voucherId: string | null;
    voucherNumber: string | null;
    field: string | null;
    message: string | null;
  }[];
};

// Only the explicitly supplied disposable database; never .env.
test(
  "entry imports: rows post through the single-entry creates, once per file",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 180_000 },
  async () => {
    const databaseUrl = process.env.HISAAB_DATA_TEST_URL;
    assert.ok(databaseUrl);
    const url = new URL(databaseUrl);
    assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
    assert.match(url.pathname, /^\/hardening_data(_[a-z0-9]+)?$/);
    const { db, pool } = createDb(url.toString(), { workload: "maintenance" });
    const mail = memorySender();
    const app = await buildApp({
      db,
      email: mail.sender,
      storage: fakeStorage(),
      env: {
        NODE_ENV: "test",
        LOG_LEVEL: "silent",
        BETTER_AUTH_SECRET: "entry-imports-fixture-only-secret-not-for-users",
        BETTER_AUTH_URL: "http://localhost:3000",
        TRUSTED_ORIGINS: ["http://localhost:8081"],
        SENTRY_TRACES_SAMPLE_RATE: 0,
      },
    });
    const tag = randomUUID().slice(0, 8);
    const headers = {
      origin: "http://localhost:8081",
      [RECOVERY_EPOCH_HEADER]: DEVELOPMENT_RECOVERY_EPOCH,
    };
    try {
      const email = `entry-imports-${tag}@example.invalid`;
      const signup = await app.inject({
        method: "POST",
        url: "/api/auth/sign-up/email",
        headers,
        payload: {
          name: "Importer",
          email,
          password: "Fixture-password-123!",
          phoneNumber: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`,
        },
      });
      assert.equal(signup.statusCode, 200, signup.body);
      const verify = await app.inject({
        method: "POST",
        url: "/api/auth/email-otp/verify-email",
        headers,
        payload: { email, otp: mail.lastCode(email) },
      });
      const cookies = verify.headers["set-cookie"];
      const cookie = (Array.isArray(cookies) ? cookies : [String(cookies)])
        .map((c) => c.split(";")[0])
        .join("; ");
      let firmId = "";
      const call = (
        method: "GET" | "POST",
        path: string,
        payload?: object,
        key = newRequestId(randomUUID()),
      ) =>
        app.inject({
          method,
          url: path,
          headers: {
            ...headers,
            cookie,
            ...(firmId ? { "x-firm-id": firmId } : {}),
            ...(method === "POST" ? { "idempotency-key": key } : {}),
          },
          payload,
        });
      const ok = async <T>(
        method: "GET" | "POST",
        path: string,
        payload?: object,
        key?: string,
      ) => {
        const reply = await call(method, path, payload, key);
        assert.ok(
          reply.statusCode < 300,
          `${path}: ${reply.statusCode} ${reply.body}`,
        );
        return reply.json<T>();
      };
      const firm = await ok<{ id: string }>("POST", "/v1/firms", {
        name: `Imports ${tag}`,
        city: "Delhi",
        stateCode: "07",
        gstin: "07AAAAA0000A1Z4",
        gstRegistration: "regular",
      });
      firmId = firm.id;
      const party = (name: string, type: "customer" | "supplier", gstin = "") =>
        ok<{ id: string }>("POST", "/v1/parties", {
          name,
          type,
          phone: "",
          city: "Delhi",
          stateCode: gstin ? gstin.slice(0, 2) : "07",
          gstin,
          creditDays: 0,
          creditLimit: 0,
          openingBalance: 0,
        });
      const customer = await party(`Rajesh ${tag}`, "customer");
      await party(`Gupta ${tag}`, "supplier", "09BBBBB1111B1ZL");
      await ok<{ id: string }>("POST", "/v1/items", {
        name: `Rice ${tag}`,
        code: `R${tag}`,
        hsn: "1006",
        group: "",
        taxType: "taxable",
        gstRate: 5,
        unit: "Pcs",
        purchasePrice: 10000,
        salePrice: 15000,
        mrp: 0,
        reorderLevel: 0,
        openingStock: 0,
      });
      const today = new Date().toISOString().slice(0, 10);
      const receipts = [
        ["date", "party", "amount", "mode", "account", "reference"],
        [today, `rajesh ${tag}`, "1,200.50", "cash", "", "R-1"],
        [today, "Nobody at all", "500", "", "", ""],
        [today, `Rajesh ${tag}`, "12.345", "", "", ""],
      ];
      const upload = (
        kind: string,
        rows: string[][],
        source = "file",
        key?: string,
      ) =>
        ok<Batch>(
          "POST",
          "/v1/entry-imports",
          { kind, source, fileName: `${kind}.csv`, rows },
          key,
        );

      // Each row on its own: one made, two with their reasons.
      const first = await upload("receipt", receipts);
      assert.equal(first.createdCount, 1);
      assert.equal(first.failedCount, 2);
      const [made, nobody, bad] = first.rows;
      assert.equal(made?.status, "created");
      assert.match(made?.voucherNumber ?? "", /\//);
      assert.equal(nobody?.status, "failed");
      assert.equal(nobody?.field, "party");
      assert.match(nobody?.message ?? "", /^Row 3: No customer or supplier/);
      assert.equal(bad?.field, "amount");
      const voucher = await ok<{ voucher: { amount: number; type: string } }>(
        "GET",
        `/v1/vouchers/${made?.voucherId}`,
      );
      assert.equal(voucher.voucher.type, "receipt");
      assert.equal(voucher.voucher.amount, 120050);

      // The same file again makes nothing twice; failed rows are tried again.
      const again = await upload("receipt", receipts);
      assert.equal(again.id, first.id);
      assert.equal(again.skippedCount, 1);
      assert.equal(again.createdCount, 1);
      assert.equal(again.rows[0]?.voucherId, made?.voucherId);
      assert.equal(again.rows[1]?.status, "failed");
      const count = await pool.query(
        "select count(*)::int as n from vouchers where firm_id = $1 and type = 'receipt'",
        [firmId],
      );
      assert.equal(count.rows[0].n, 1);

      // Purchases first (stock is FIFO-costed, so a sale needs stock on the date).
      const bought = await upload("purchase", [
        ["ref", "date", "party", "supplierBillNo", "item", "qty", "rate"],
        ["P1", today, `Gupta ${tag}`, "G-77", `R${tag}`, "10", "100"],
      ]);
      assert.equal(bought.createdCount, 1, JSON.stringify(bought.rows));
      const purchase = await ok<{ voucher: { supplierInvoiceNo?: string } }>(
        "GET",
        `/v1/vouchers/${bought.rows[0]?.voucherId}`,
      );
      assert.equal(purchase.voucher.supplierInvoiceNo, "G-77");

      // Sales: rows with one ref are one bill, through the normal sale create.
      const sales = await upload("sale", [
        ["ref", "date", "party", "item", "qty", "rate", "gstRate"],
        ["A1", today, `Rajesh ${tag}`, `R${tag}`, "2", "150", ""],
        ["A1", today, "", `Rice ${tag}`, "1", "100", "5"],
        ["A2", today, `Gupta ${tag}`, `R${tag}`, "1", "100", ""],
      ]);
      assert.equal(sales.createdCount, 1, JSON.stringify(sales.rows));
      assert.deepEqual(sales.rows[0]?.rows, [2, 3]);
      const sale = await ok<{
        voucher: { lines: unknown[]; partyId: string; amount: number };
      }>("GET", `/v1/vouchers/${sales.rows[0]?.voucherId}`);
      assert.equal(sale.voucher.lines.length, 2);
      assert.equal(sale.voucher.partyId, customer.id);
      assert.equal(sale.voucher.amount, 42000);
      assert.match(sales.rows[1]?.message ?? "", /supplier/);

      // Journals must balance; the core create checks the accounts.
      const journal = await upload("journal", [
        ["ref", "date", "account", "debit", "credit", "narration"],
        ["J1", today, "Expense: Rent", "5000", "", "Rent"],
        ["J1", today, "Cash", "", "5000", ""],
      ]);
      assert.equal(journal.createdCount, 1, JSON.stringify(journal.rows));

      // The grid is known by its request key, not its content.
      const grid = [
        ["date", "head", "amount"],
        [today, "Tea", "40"],
      ];
      const key = newRequestId(randomUUID());
      const g1 = await upload("expense", grid, "grid", key);
      const g2 = await upload("expense", grid, "grid", key);
      const g3 = await upload("expense", grid, "grid");
      assert.equal(g1.createdCount, 1, JSON.stringify(g1.rows));
      assert.equal(g2.id, g1.id);
      assert.equal(g2.skippedCount, 1);
      assert.notEqual(g3.id, g1.id);
      assert.equal(g3.createdCount, 1);
      // The same key for another kind is refused.
      const reused = await call(
        "POST",
        "/v1/entry-imports",
        { kind: "payment", source: "grid", fileName: "grid", rows: grid },
        key,
      );
      assert.ok([409, 422].includes(reused.statusCode), reused.body);

      // A missing column stops the sheet before any row is tried.
      const missing = await call("POST", "/v1/entry-imports", {
        kind: "payment",
        source: "file",
        fileName: "p.csv",
        rows: [
          ["date", "amount"],
          [today, "1"],
        ],
      });
      assert.equal(missing.statusCode, 422);
      assert.match(missing.body, /party/);

      // The log: newest first, and each batch's rows.
      const list = await ok<{ id: string; kind: string }[]>(
        "GET",
        "/v1/entry-imports",
      );
      assert.ok(list.some((b) => b.id === first.id));
      const log = await ok<Batch>("GET", `/v1/entry-imports/${first.id}`);
      assert.deepEqual(
        log.rows.map((r) => r.status),
        ["created", "failed", "failed"],
      );
      const other = await call("GET", `/v1/entry-imports/${randomUUID()}`);
      assert.equal(other.statusCode, 404);
    } finally {
      await app.close();
      await pool.end();
    }
  },
);
