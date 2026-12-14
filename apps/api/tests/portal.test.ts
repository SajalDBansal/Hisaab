import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import {
  DEVELOPMENT_RECOVERY_EPOCH,
  RECOVERY_EPOCH_HEADER,
  newRequestId,
} from "@repo/contracts";
import { createDb, schema } from "@repo/backend/db/client";
import { buildApp } from "../src/app";
import { memorySender } from "../src/lib/email";
import { fakeStorage } from "../src/lib/storage";
import { portalTokens } from "../src/modules/portal/portal.routes";

const SECRET = "portal-fixture-only-secret-not-for-real-users";

// Only the explicitly supplied disposable database; never .env.
test(
  "portal (T15): signed, expiring, revocable links that show one party only",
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
        BETTER_AUTH_SECRET: SECRET,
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
      async function account(suffix: string) {
        const email = `portal-${tag}-${suffix}@example.invalid`;
        const signup = await app.inject({
          method: "POST",
          url: "/api/auth/sign-up/email",
          headers,
          payload: {
            name: `Portal ${suffix}`,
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
        assert.equal(verify.statusCode, 200, verify.body);
        const cookies = verify.headers["set-cookie"];
        return {
          id: verify.json<{ user: { id: string } }>().user.id,
          cookie: (Array.isArray(cookies) ? cookies : [String(cookies)])
            .map((c) => c.split(";")[0])
            .join("; "),
        };
      }
      const owner = await account("owner");
      const viewer = await account("viewer");
      let firmId = "";
      type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
      type Who = { cookie: string };
      const call = (
        who: Who,
        method: Method,
        path: string,
        payload?: object,
        extra: Record<string, string> = {},
      ) =>
        app.inject({
          method,
          url: path,
          headers: {
            ...headers,
            cookie: who.cookie,
            ...(firmId ? { "x-firm-id": firmId } : {}),
            ...(method === "POST"
              ? { "idempotency-key": newRequestId(randomUUID()) }
              : {}),
            ...extra,
          },
          payload,
        });
      const ok = async <T>(
        who: Who,
        method: Method,
        path: string,
        payload?: object,
        extra?: Record<string, string>,
      ) => {
        const reply = await call(who, method, path, payload, extra);
        assert.ok(
          reply.statusCode < 300,
          `${path}: ${reply.statusCode} ${reply.body}`,
        );
        return reply.json<T>();
      };
      // The party's side: no cookie, no firm header.
      const visit = (path: string) => app.inject({ method: "GET", url: path });
      type Link = {
        link: {
          url: string;
          views: number;
          lastViewedIp: string | null;
        } | null;
      };
      const linkOf = (view: Link) => {
        assert.ok(view.link);
        return view.link;
      };
      const tokenOf = (view: Link) => linkOf(view).url.split("/").pop() ?? "";
      let featureVersion = 0;
      const setPortal = async (on: boolean) => {
        const put = await call(
          owner,
          "PUT",
          "/v1/settings/features",
          { portal: on },
          { "if-match": String(featureVersion) },
        );
        assert.equal(put.statusCode, 200, put.body);
        featureVersion = put.json<{ version: number }>().version;
      };

      const firm = await ok<{ id: string }>(owner, "POST", "/v1/firms", {
        name: `Portal ${tag}`,
        city: "Delhi",
        stateCode: "07",
        gstin: "07AAAAA0000A1Z4",
        gstRegistration: "regular",
      });
      firmId = firm.id;
      await db
        .insert(schema.member)
        .values({ organizationId: firmId, userId: viewer.id, role: "viewer" });
      const customer = (name: string) =>
        ok<{ id: string }>(owner, "POST", "/v1/parties", {
          name,
          type: "customer",
          phone: "",
          city: "Delhi",
          stateCode: "07",
          creditDays: 15,
          creditLimit: 0,
          openingBalance: 0,
        });
      const asha = await customer(`Asha ${tag}`);
      const other = await customer(`Other ${tag}`);
      const supplier = await ok<{ id: string }>(owner, "POST", "/v1/parties", {
        name: `Supplier ${tag}`,
        type: "supplier",
        phone: "",
        city: "Delhi",
        stateCode: "09",
        gstin: "09BBBBB1111B1ZL",
        creditDays: 0,
        creditLimit: 0,
        openingBalance: 0,
      });
      const item = await ok<{ id: string }>(owner, "POST", "/v1/items", {
        name: `Soap ${tag}`,
        code: `SOAP${tag}`,
        hsn: "3401",
        group: "",
        taxType: "taxable",
        gstRate: 18,
        unit: "Pcs",
        purchasePrice: 2000,
        salePrice: 3000,
        mrp: 0,
        reorderLevel: 0,
        openingStock: 0,
      });
      const { fyStart } = await ok<{ fyStart: string }>(
        owner,
        "GET",
        "/v1/firms/current",
      );
      const purchase = await ok<{ id: string }>(
        owner,
        "POST",
        "/v1/purchases",
        {
          partyId: supplier.id,
          date: fyStart,
          lines: [{ itemId: item.id, qty: 20, rate: 2000, gstRate: 18 }],
          charges: [],
        },
      );
      const sale = async (partyId: string, qty: number) =>
        ok<{ id: string; number: string; amount: number }>(
          owner,
          "POST",
          "/v1/sales",
          {
            partyId,
            date: fyStart,
            lines: [{ itemId: item.id, qty, rate: 3000, gstRate: 18 }],
            charges: [],
          },
        );
      const ashaBill = await sale(asha.id, 2);
      const otherBill = await sale(other.id, 3);
      await ok(owner, "PATCH", "/v1/settings/invoice", {
        upiQr: { upiId: "shop@okhdfc", payeeName: "Portal Shop" },
      });

      // ---- Off by default: no link can be made ----
      const off = await call(
        owner,
        "POST",
        `/v1/parties/${asha.id}/portal-link`,
        { days: 30 },
      );
      assert.equal(off.statusCode, 409, off.body);
      assert.equal(off.json().error.code, "FEATURE_OFF");
      await setPortal(true);

      // Only roles with the accounts right share books outside the firm.
      const denied = await call(
        viewer,
        "POST",
        `/v1/parties/${asha.id}/portal-link`,
        { days: 30 },
      );
      assert.equal(denied.statusCode, 403, denied.body);
      const missing = await call(
        owner,
        "POST",
        `/v1/parties/${randomUUID()}/portal-link`,
        { days: 30 },
      );
      assert.equal(missing.statusCode, 404, missing.body);

      const made = await ok<Link>(
        owner,
        "POST",
        `/v1/parties/${asha.id}/portal-link`,
        { days: 30 },
      );
      assert.match(
        linkOf(made).url,
        /^http:\/\/localhost:3000\/portal\/[\w-]{22}\.[\w-]{43}$/,
      );
      const token = tokenOf(made);
      // The firm sees the same link again; the database holds no token.
      const again = await ok<Link>(
        owner,
        "GET",
        `/v1/parties/${asha.id}/portal-link`,
      );
      assert.equal(linkOf(again).url, linkOf(made).url);
      const [stored] = await db
        .select()
        .from(schema.portalLinks)
        .where(eq(schema.portalLinks.partyId, asha.id));
      assert.ok(stored);
      assert.ok(!JSON.stringify(stored).includes(String(token.split(".")[1])));

      // ---- The party's view: its own statement, bills and UPI only ----
      const json = await visit(`/v1/portal/${token}`);
      assert.equal(json.statusCode, 200, json.body);
      assert.equal(json.headers["cache-control"], "no-store");
      assert.equal(json.headers["referrer-policy"], "no-referrer");
      const data = json.json<{
        party: { name: string };
        openBills: { id: string }[];
        due: number;
        upi: { link: string } | null;
      }>();
      assert.equal(data.party.name, `Asha ${tag}`);
      assert.deepEqual(
        data.openBills.map((b) => b.id),
        [ashaBill.id],
      );
      assert.equal(data.due, ashaBill.amount);
      assert.match(String(data.upi?.link), /pa=shop%40okhdfc/);
      for (const secret of [
        other.id,
        otherBill.number,
        `Other ${tag}`,
        "purchasePrice",
        firmId,
        asha.id,
      ])
        assert.ok(!json.body.includes(secret), `leaked ${secret}`);

      const page = await visit(`/portal/${token}`);
      assert.equal(page.statusCode, 200, page.body);
      assert.match(String(page.headers["content-type"]), /text\/html/);
      assert.match(
        String(page.headers["content-security-policy"]),
        /default-src 'none'/,
      );
      assert.ok(page.body.includes(`Asha ${tag}`));
      assert.ok(!page.body.includes("<script"));
      const statement = await visit(`/portal/${token}/statement`);
      assert.equal(statement.statusCode, 200, statement.body);
      assert.ok(statement.body.includes("STATEMENT OF ACCOUNT"));
      const bill = await visit(`/portal/${token}/bills/${ashaBill.id}`);
      assert.equal(bill.statusCode, 200, bill.body);
      assert.ok(bill.body.includes(ashaBill.number));
      // No PDF storage in this app: a clear answer, not a crash.
      assert.equal(
        (await visit(`/portal/${token}/bills/${ashaBill.id}/pdf`)).statusCode,
        503,
      );

      // ---- Cross-party and cross-type: the same 404 as a bad link ----
      for (const id of [otherBill.id, purchase.id, randomUUID()]) {
        const reply = await visit(`/portal/${token}/bills/${id}`);
        assert.equal(reply.statusCode, 404, `${id}: ${reply.body}`);
        assert.equal(reply.json().error.code, "PORTAL_LINK_INVALID");
      }

      // ---- Wrong tokens ----
      const [head, mac] = token.split(".") as [string, string];
      const flipped = `${head}.${mac.slice(0, -1)}${mac.endsWith("A") ? "B" : "A"}`;
      const forged = portalTokens(
        "some-other-secret-of-at-least-32-chars",
      ).issue(stored.id);
      const unknown = portalTokens(SECRET).issue(randomUUID());
      for (const bad of [flipped, forged, unknown])
        assert.equal((await visit(`/v1/portal/${bad}`)).statusCode, 404, bad);
      assert.equal((await visit(`/v1/portal/not-a-token`)).statusCode, 400);

      // The view log: count, time and only the network part of the address.
      const seen = await ok<Link>(
        owner,
        "GET",
        `/v1/parties/${asha.id}/portal-link`,
      );
      assert.equal(linkOf(seen).views, 2);
      assert.equal(linkOf(seen).lastViewedIp, "127.0.0.0");

      // ---- Expired ----
      await db
        .update(schema.portalLinks)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.portalLinks.id, stored.id));
      assert.equal((await visit(`/v1/portal/${token}`)).statusCode, 404);
      assert.equal(
        (await ok<Link>(owner, "GET", `/v1/parties/${asha.id}/portal-link`))
          .link,
        null,
      );

      // ---- Regenerate: the old link stops, the new one works; revoke ends it ----
      const first = tokenOf(
        await ok<Link>(owner, "POST", `/v1/parties/${asha.id}/portal-link`, {
          days: 7,
        }),
      );
      const second = tokenOf(
        await ok<Link>(owner, "POST", `/v1/parties/${asha.id}/portal-link`, {
          days: 90,
        }),
      );
      assert.equal((await visit(`/v1/portal/${first}`)).statusCode, 404);
      assert.equal((await visit(`/v1/portal/${second}`)).statusCode, 200);
      const otherToken = tokenOf(
        await ok<Link>(owner, "POST", `/v1/parties/${other.id}/portal-link`, {
          days: 30,
        }),
      );
      // Another party's link never opens Asha's bill.
      assert.equal(
        (await visit(`/portal/${otherToken}/bills/${ashaBill.id}`)).statusCode,
        404,
      );
      await ok(owner, "DELETE", `/v1/parties/${asha.id}/portal-link`);
      assert.equal((await visit(`/v1/portal/${second}`)).statusCode, 404);

      // ---- Feature off kills every link for good ----
      assert.equal((await visit(`/v1/portal/${otherToken}`)).statusCode, 200);
      await setPortal(false);
      assert.equal((await visit(`/v1/portal/${otherToken}`)).statusCode, 404);
      await setPortal(true);
      assert.equal((await visit(`/v1/portal/${otherToken}`)).statusCode, 404);

      // ---- Rate limited per address ----
      let limited = false;
      for (let i = 0; i < 70 && !limited; i += 1)
        limited = (await visit(`/v1/portal/${flipped}`)).statusCode === 429;
      assert.ok(limited, "the public portal is rate limited");
    } finally {
      await app.close();
      await pool.end();
    }
  },
);
