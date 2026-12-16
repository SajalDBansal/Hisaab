/** Deleting an account: the lock, the 30-day wait, cancelling, and what is erased. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { schema } from "@repo/backend/db/client";
import {
  DELETION_DAYS,
  purgeDueAccounts,
} from "@repo/backend/modules/account-deletion/account-deletion";
import { eq, sql } from "drizzle-orm";
import { catalogFixture } from "./catalog-fixture";

const PASSWORD = "Fixture-password-123!";
const DAY = 86_400_000;

test(
  "an account and its firms are locked, can come back, and are erased after 30 days",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 120_000 },
  async () => {
    const f = await catalogFixture("account-deletion");
    try {
      const { db, owner } = f;
      const firmId = f.firmId();
      const helper = await f.account("helper");
      const other = await f.account("other");
      await db.insert(schema.member).values({
        organizationId: firmId,
        userId: helper.id,
        role: "accountant",
      });
      const emailOf = async (id: string) =>
        (await db.select().from(schema.user).where(eq(schema.user.id, id)))[0]
          ?.email;
      const ownerEmail = await emailOf(owner.id);
      assert.ok(ownerEmail);

      // Books with entries that point at each other, made partly by the helper.
      const [supplier, customer, item] = await Promise.all([
        f.party("supplier"),
        f.party("customer"),
        f.item(),
      ]);
      await f.ok(owner, "POST", "/v1/purchases", {
        partyId: supplier.id,
        date: f.today,
        lines: [{ itemId: item.id, qty: 5, rate: 10000, gstRate: 0 }],
        charges: [],
      });
      const [sale] = await f.ok<{ id: string }[]>(
        helper,
        "POST",
        "/v1/sales/split",
        {
          partyId: customer.id,
          date: f.today,
          lines: [{ itemId: item.id, qty: 2, rate: 15000, gstRate: 0 }],
          charges: [],
        },
      );
      assert.ok(sale);
      await db
        .update(schema.vouchers)
        .set({ againstId: sale.id })
        .where(
          sql`${schema.vouchers.firmId} = ${firmId} and ${schema.vouchers.type} = 'purchase'`,
        );

      // A second firm, of someone else, where the leaving owner worked.
      const otherFirm = await f.ok<{ id: string }>(other, "POST", "/v1/firms", {
        name: `Stays ${f.tag}`,
        city: "Delhi",
        stateCode: "07",
        gstRegistration: "unregistered",
      });
      await db.insert(schema.member).values({
        organizationId: otherFirm.id,
        userId: owner.id,
        role: "accountant",
      });
      const keptCustomer = {
        name: "Kept customer",
        type: "customer",
        phone: "",
        city: "Delhi",
        stateCode: "07",
        gstin: "",
        creditDays: 0,
        creditLimit: 0,
        openingBalance: 0,
      };
      const elsewhere = { "x-firm-id": otherFirm.id };
      await f.ok(owner, "POST", "/v1/parties", keptCustomer, elsewhere);

      const ask = (password: string) =>
        f.call(owner, "POST", "/v1/me/delete-account", { password });
      const purge = (days: number) =>
        purgeDueAccounts(
          db,
          {
            async removeFirmFiles(id) {
              removed.push(id);
            },
          },
          { now: new Date(Date.now() + days * DAY) },
        );
      const removed: string[] = [];

      // The password is checked first.
      assert.ok((await ask("wrong-password")).statusCode >= 400);
      assert.equal(
        (await f.call(helper, "GET", "/v1/parties")).statusCode,
        200,
      );

      const asked = await ask(PASSWORD);
      assert.equal(asked.statusCode, 200, asked.body);
      const { deleteAfter } = asked.json<{ deleteAfter: string }>();
      const days = (new Date(deleteAfter).getTime() - Date.now()) / DAY;
      assert.ok(Math.abs(days - DELETION_DAYS) < 0.01);
      assert.deepEqual(f.mail.deletions, [ownerEmail]);

      // Logged out everywhere; the firm is locked for its other members too.
      assert.equal((await f.call(owner, "GET", "/v1/me")).statusCode, 401);
      const locked = await f.call(helper, "GET", "/v1/parties");
      assert.equal(locked.statusCode, 403);
      assert.match(locked.body, /FIRM_CLOSING/);
      const save = await f.call(helper, "POST", "/v1/parties", keptCustomer);
      assert.match(save.body, /FIRM_CLOSING/);
      assert.equal(
        (await f.call(other, "GET", "/v1/parties", undefined, elsewhere))
          .statusCode,
        200,
      );

      // Not before the time is over.
      assert.equal((await purge(DELETION_DAYS - 1)).accounts, 0);

      // Logging in cancels it and opens the firm again.
      const signIn = () =>
        f.app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          headers: { origin: "http://localhost:8081" },
          payload: { email: ownerEmail, password: PASSWORD },
        });
      const back = await signIn();
      assert.equal(back.statusCode, 200, back.body);
      assert.equal(
        (await f.call(helper, "GET", "/v1/parties")).statusCode,
        200,
      );
      await purge(DELETION_DAYS + 1);
      assert.ok(await emailOf(owner.id));

      // Asked again and left alone: everything goes.
      const cookies = back.headers["set-cookie"];
      owner.cookie = (Array.isArray(cookies) ? cookies : [String(cookies)])
        .map((c) => c.split(";")[0])
        .join("; ");
      assert.equal((await ask(PASSWORD)).statusCode, 200);

      // Files that can't be removed keep the whole account for the next night.
      const broken = await purgeDueAccounts(
        db,
        {
          removeFirmFiles: () => Promise.reject(new Error("storage is down")),
        },
        { now: new Date(Date.now() + (DELETION_DAYS + 1) * DAY) },
      );
      assert.equal(broken.accounts, 0);
      assert.ok(broken.failed.length >= 1);
      assert.ok(await emailOf(owner.id));

      const done = await purge(DELETION_DAYS + 1);
      assert.deepEqual(done.failed, []);
      assert.ok(removed.includes(firmId));
      assert.ok(!removed.includes(otherFirm.id));
      assert.equal(await emailOf(owner.id), undefined);

      // Nothing of the firm is left in any table; the other firm is untouched.
      const { rows: tables } = await db.execute<{ name: string }>(
        sql`select table_name as name from information_schema.columns where table_schema = 'public' and column_name = 'firm_id'`,
      );
      assert.ok(tables.length > 40);
      for (const { name } of tables) {
        const { rows } = await db.execute<{ n: number }>(
          sql`select count(*)::int as n from ${sql.identifier(name)} where firm_id = ${firmId}`,
        );
        assert.equal(rows[0]?.n, 0, name);
      }
      const [kept] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.parties)
        .where(eq(schema.parties.firmId, otherFirm.id));
      assert.equal(kept?.n, 1);
      assert.ok(await emailOf(helper.id));

      // The append-only guards are back on.
      await assert.rejects(
        db.execute(sql`truncate audit_log`),
        (e: Error & { cause?: Error }) =>
          /append-only/.test(`${e.message} ${e.cause?.message}`),
      );
      const { rows: off } = await db.execute(
        sql`select tgname from pg_trigger where not tgisinternal and tgenabled = 'D'`,
      );
      assert.deepEqual(off, []);

      // The email can be used for a new account.
      const again = await f.app.inject({
        method: "POST",
        url: "/api/auth/sign-up/email",
        headers: { origin: "http://localhost:8081" },
        payload: {
          name: "Back again",
          email: ownerEmail,
          password: PASSWORD,
          phoneNumber: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`,
        },
      });
      assert.equal(again.statusCode, 200, again.body);
    } finally {
      await f.close();
    }
  },
);
