import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  DEVELOPMENT_RECOVERY_EPOCH,
  RECOVERY_EPOCH_HEADER,
  newRequestId,
} from "@repo/contracts";
import { createDb } from "@repo/backend/db/client";
import { requireFeature } from "@repo/backend/modules/features/features.repo";
import { buildApp } from "../src/app";
import { memorySender } from "../src/lib/email";
import { fakeStorage } from "../src/lib/storage";

// Only the explicitly supplied disposable database; never .env.
test(
  "features: every optional module is off until the owner switches it on",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 120_000 },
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
        BETTER_AUTH_SECRET: "features-fixture-only-secret-not-for-real-users",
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
      const email = `features-${tag}@example.invalid`;
      const signup = await app.inject({
        method: "POST",
        url: "/api/auth/sign-up/email",
        headers,
        payload: {
          name: "Features",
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
      const call = (method: "GET" | "POST", path: string, payload?: object) =>
        app.inject({
          method,
          url: path,
          headers: {
            ...headers,
            cookie,
            ...(firmId ? { "x-firm-id": firmId } : {}),
            ...(method === "POST"
              ? { "idempotency-key": newRequestId(randomUUID()) }
              : {}),
          },
          payload,
        });
      const ok = async <T>(
        method: "GET" | "POST",
        path: string,
        payload?: object,
      ) => {
        const reply = await call(method, path, payload);
        assert.ok(
          reply.statusCode < 300,
          `${path}: ${reply.statusCode} ${reply.body}`,
        );
        return reply.json<T>();
      };
      const firm = await ok<{ id: string; fyStart?: string }>(
        "POST",
        "/v1/firms",
        {
          name: `Features ${tag}`,
          city: "Delhi",
          stateCode: "07",
          gstin: "07AAAAA0000A1Z4",
          gstRegistration: "regular",
        },
      );
      firmId = firm.id;
      const put = (version: number, payload: object) =>
        app.inject({
          method: "PUT",
          url: "/v1/settings/features",
          headers: {
            ...headers,
            cookie,
            "x-firm-id": firmId,
            "if-match": String(version),
          },
          payload,
        });

      // Everything starts off.
      const first = await ok<{
        features: Record<string, boolean>;
        version: number;
      }>("GET", "/v1/settings/features");
      assert.equal(first.version, 0);
      assert.ok(Object.values(first.features).every((on) => on === false));
      await assert.rejects(
        requireFeature(db, firmId, "godowns"),
        /switched off/,
      );

      // A stale version is refused; a change keeps the switches not sent.
      assert.equal((await put(3, { godowns: true })).statusCode, 409);
      const on = await put(0, { godowns: true, payroll: true });
      assert.equal(on.statusCode, 200, on.body);
      assert.deepEqual(on.json().features, {
        ...first.features,
        godowns: true,
        payroll: true,
      });
      const next = await put(1, { payroll: false });
      assert.equal(next.statusCode, 200, next.body);
      assert.equal(next.json().features.godowns, true);
      assert.equal(next.json().features.payroll, false);
      await requireFeature(db, firmId, "godowns");
      await assert.rejects(
        requireFeature(db, firmId, "payroll"),
        /Payroll is switched off/,
      );

      // Unknown switches are refused by the contract.
      assert.equal((await put(2, { teleport: true })).statusCode, 400);
    } finally {
      await app.close();
      await pool.end();
    }
  },
);
