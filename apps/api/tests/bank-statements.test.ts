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
  "bank statements: lines match entries on the bank account and tick them off",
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
      const email = `bank-statements-${tag}@example.invalid`;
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
        name: `Statements ${tag}`,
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
      const bank = await ok<{ id: string }>("POST", "/v1/ledgers", {
        name: `HDFC ${tag}`,
        kind: "bank",
        shortName: "HDFC 4521",
        openingBalance: 0,
      });
      const imported = await ok<Batch>("POST", "/v1/entry-imports", {
        kind: "receipt",
        source: "file",
        fileName: "r.csv",
        rows: [
          ["date", "party", "amount", "mode", "account", "reference"],
          [today, `Rajesh ${tag}`, "1200", "bank", `HDFC ${tag}`, "556677"],
          [today, `Rajesh ${tag}`, "1200", "bank", `HDFC ${tag}`, ""],
        ],
      });
      assert.equal(imported.createdCount, 2, JSON.stringify(imported.rows));
      const [withRef, plain] = imported.rows.map((r) => r.voucherId ?? "");
      type Line = {
        id: string;
        status: string;
        suggested: boolean;
        version: number;
        voucherId: string | null;
        match: { voucherId: string } | null;
      };
      type View = {
        statement: { id: string; matchedCount: number; openCount: number };
        lines: Line[];
        open: { voucherId: string }[];
      };
      const statementLines = [
        {
          lineNo: 5,
          date: today,
          narration: "NEFT CR-RAJESH",
          reference: "",
          debit: 0,
          credit: 120000,
          balance: 120000,
        },
        {
          lineNo: 6,
          date: today,
          narration: "CHQ 556677 RAJESH",
          reference: "556677",
          debit: 0,
          credit: 120000,
          balance: 240000,
        },
        {
          lineNo: 7,
          date: today,
          narration: "SMS CHARGES",
          reference: "",
          debit: 1770,
          credit: 0,
          balance: 238230,
        },
      ];
      const uploaded = await ok<{
        statement: { id: string; addedCount: number };
        duplicates: number;
        alreadyUploaded: boolean;
      }>("POST", "/v1/bank-statements", {
        ledgerId: bank.id,
        fileName: "hdfc.csv",
        lines: statementLines,
      });
      assert.equal(uploaded.statement.addedCount, 3);
      const sid = uploaded.statement.id;
      let view = await ok<View>("GET", `/v1/bank-statements/${sid}`);
      // The reference wins: the cheque line gets the receipt with that number.
      const byNo = (n: number) => view.lines[n] as Line;
      assert.equal(byNo(1).match?.voucherId, withRef);
      assert.equal(byNo(0).match?.voucherId, plain);
      assert.ok(byNo(0).suggested && byNo(1).suggested);
      assert.equal(byNo(2).match, null);

      // The same file again stores nothing; an overlapping one skips known lines.
      const again = await ok<{ alreadyUploaded: boolean }>(
        "POST",
        "/v1/bank-statements",
        { ledgerId: bank.id, fileName: "hdfc.csv", lines: statementLines },
      );
      assert.equal(again.alreadyUploaded, true);
      const overlap = await ok<{
        statement: { id: string; addedCount: number };
        duplicates: number;
      }>("POST", "/v1/bank-statements", {
        ledgerId: bank.id,
        fileName: "hdfc-2.csv",
        lines: [
          statementLines[2],
          { ...statementLines[2], lineNo: 8, balance: 236460 },
        ],
      });
      assert.equal(overlap.duplicates, 1);
      assert.equal(overlap.statement.addedCount, 1);

      // Confirm the suggestions: both receipts are ticked off on the line date.
      const confirmed = await ok<{ confirmed: number; view: View }>(
        "POST",
        `/v1/bank-statements/${sid}/confirm`,
        {
          lines: view.lines
            .filter((l) => l.suggested && l.match)
            .map((l) => ({
              id: l.id,
              version: l.version,
              voucherId: l.match?.voucherId,
            })),
        },
      );
      assert.equal(confirmed.confirmed, 2);
      view = confirmed.view;
      assert.equal(view.statement.matchedCount, 2);
      const rec = await ok<{ unclearedIn: number }>(
        "GET",
        `/v1/ledgers/${bank.id}/reconciliation`,
      );
      assert.equal(rec.unclearedIn, 0);

      const act = (line: Line, payload: object, version = line.version) =>
        app.inject({
          method: "POST",
          url: `/v1/bank-statements/${sid}/lines/${line.id}`,
          headers: {
            ...headers,
            cookie,
            "x-firm-id": firmId,
            "if-match": String(version),
          },
          payload,
        });
      // An unmatched charge becomes an expense, then is matched to it.
      const charge = byNo(2);
      const wrong = await act(charge, { action: "match", voucherId: plain });
      assert.equal(wrong.statusCode, 409, wrong.body);
      const expense = await ok<{ id: string }>("POST", "/v1/expenses", {
        date: today,
        expenseHead: "Bank charges",
        amount: 1770,
        mode: "bank",
        ledgerId: bank.id,
      });
      const stale = await act(
        charge,
        { action: "match", voucherId: expense.id },
        charge.version + 5,
      );
      assert.equal(stale.statusCode, 409);
      const matched = await act(charge, {
        action: "match",
        voucherId: expense.id,
      });
      assert.equal(matched.statusCode, 200, matched.body);
      view = matched.json<View>();
      assert.equal(view.lines[2]?.status, "matched");

      // Unmatch puts the entry back as not in the bank; ignore and bring back.
      const unmatched = await act(view.lines[0] as Line, {
        action: "unmatch",
      });
      assert.equal(unmatched.statusCode, 200, unmatched.body);
      view = unmatched.json<View>();
      assert.equal(view.lines[0]?.status, "open");
      assert.ok(view.open.some((c) => c.voucherId === plain));
      const ignored = await act(view.lines[0] as Line, { action: "ignore" });
      view = ignored.json<View>();
      assert.equal(view.lines[0]?.status, "ignored");
      const back = await act(view.lines[0] as Line, { action: "reopen" });
      assert.equal(back.json<View>().lines[0]?.status, "open");

      // Matched lines keep the statement; another account's id is not found.
      const removing = await app.inject({
        method: "DELETE",
        url: `/v1/bank-statements/${sid}`,
        headers: { ...headers, cookie, "x-firm-id": firmId },
      });
      assert.equal(removing.statusCode, 409);
      const other = await call("POST", "/v1/bank-statements", {
        ledgerId: randomUUID(),
        fileName: "x.csv",
        lines: statementLines,
      });
      assert.equal(other.statusCode, 404);
      const list = await ok<{ id: string }[]>(
        "GET",
        `/v1/bank-statements?ledgerId=${bank.id}`,
      );
      assert.equal(list.length, 2);
      void customer;
    } finally {
      await app.close();
      await pool.end();
    }
  },
);
