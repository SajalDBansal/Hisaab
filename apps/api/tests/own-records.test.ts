/** "Only own records" (doc 37, T57): a colleague's entries show up nowhere. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { v7 as uuidv7 } from "uuid";
import { schema } from "@repo/backend/db/client";
import { catalogFixture } from "./catalog-fixture";

test(
  "staff limited to their own records can't reach a colleague's entries by any read",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 120_000 },
  async () => {
    const f = await catalogFixture("own-records");
    try {
      const { db, owner } = f;
      const firmId = f.firmId();
      const staff = await f.account("staff");
      const roles = await f.ok<{ custom: { id: string }[] }>(
        owner,
        "POST",
        "/v1/firms/current/roles",
        {
          name: "Counter staff",
          rights: {
            permissions: ["sales"],
            vouchers: {
              sale: ["view", "create"],
              "sales-order": ["view", "create"],
              estimate: ["view", "create"],
              receipt: ["view", "create"],
            },
            flags: {
              hidePurchaseRate: true,
              viewProfitMargin: false,
              ownRecordsOnly: true,
              viewAudit: false,
              restoreCancelled: false,
            },
          },
        },
      );
      const role = roles.custom[0];
      assert.ok(role);
      await db.insert(schema.member).values({
        organizationId: firmId,
        userId: staff.id,
        role: role.id,
      });

      const customer = await f.party("customer");
      const item = await f.item({ openingStock: 50 });
      const past = new Date(Date.now() - 20 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const sell = async (who: typeof owner, date: string) => {
        const [bill] = await f.ok<{ id: string; number: string }[]>(
          who,
          "POST",
          "/v1/sales/split",
          {
            partyId: customer.id,
            date,
            lines: [{ itemId: item.id, qty: 1, rate: 15000, gstRate: 0 }],
            charges: [],
          },
        );
        assert.ok(bill);
        return bill;
      };
      const theirs = await sell(owner, past);
      const mine = await sell(staff, f.today);
      const order = await f.ok<{ id: string; number: string }>(
        owner,
        "POST",
        "/v1/orders/sales-order",
        {
          partyId: customer.id,
          date: f.today,
          lines: [{ itemId: item.id, qty: 1, rate: 15000, gstRate: 0 }],
          charges: [],
        },
      );
      const estimate = await f.ok<{ id: string; number: string }>(
        owner,
        "POST",
        "/v1/orders/estimate",
        {
          partyId: customer.id,
          date: f.today,
          validUntil: f.today,
          lines: [{ itemId: item.id, qty: 1, rate: 15000, gstRate: 0 }],
          charges: [],
        },
      );
      const reminders = { enabled: true, minAmount: 0 };
      await db
        .insert(schema.reminderSettings)
        .values({ firmId, ...reminders })
        .onConflictDoUpdate({
          target: schema.reminderSettings.firmId,
          set: reminders,
        });
      const documentId = randomUUID();
      await db.insert(schema.documents).values({
        id: documentId,
        firmId,
        name: "Their delivery photo",
        kind: "bill",
        s3Key: `firms/${firmId}/documents/${documentId}.jpg`,
        readyAt: new Date(),
        uploadedOn: f.today,
        voucherId: theirs.id,
        partyId: customer.id,
      });
      const messageId = randomUUID();
      await db.insert(schema.messageLog).values({
        id: messageId,
        firmId,
        kind: "voucher",
        dedupeKey: `test:${messageId}`,
        recipient: "their-customer@example.invalid",
        subject: `Invoice ${theirs.number}`,
        voucherId: theirs.id,
        partyId: customer.id,
        createdBy: owner.id,
      });

      const leaks: string[] = [];
      for (const path of [
        "/v1/vouchers",
        "/v1/vouchers/page",
        "/v1/vouchers/invoices?type=sale",
        "/v1/vouchers/invoices/page?type=sale",
        "/v1/vouchers/orders?type=sales-order",
        "/v1/vouchers/orders/page?type=sales-order",
        "/v1/vouchers/orders?type=estimate",
        "/v1/vouchers/cancelled",
        `/v1/vouchers/${theirs.id}`,
        `/v1/vouchers/${theirs.id}/print`,
        `/v1/vouchers/${theirs.id}/returnable`,
        `/v1/orders/${order.id}/fulfillment`,
        `/v1/search?q=${encodeURIComponent(theirs.number)}`,
        "/v1/documents",
        `/v1/documents?voucherId=${theirs.id}`,
        `/v1/documents/${documentId}/download-url`,
        `/v1/parties/${customer.id}`,
        `/v1/parties/${customer.id}/items`,
        `/v1/parties/${customer.id}/items/${item.id}`,
        `/v1/items/${item.id}/parties`,
        `/v1/items/${item.id}`,
        "/v1/reminders/due",
        "/v1/notifications",
        "/v1/messages",
        "/v1/entries",
        "/v1/recurring",
        "/v1/sync/changes",
      ]) {
        const reply = await f.call(staff, "GET", path);
        assert.ok(
          ![400, 409, 500].includes(reply.statusCode),
          `${path}: ${reply.body}`,
        );
        const shown = [
          theirs.id,
          // Search repeats what was typed.
          ...(path.startsWith("/v1/search") ? [] : [theirs.number]),
          order.id,
          order.number,
          estimate.id,
          estimate.number,
          documentId,
          messageId,
        ].filter((text) => reply.statusCode < 300 && reply.body.includes(text));
        if (shown.length)
          leaks.push(`${path} (${reply.statusCode}): ${shown.join(", ")}`);
      }
      assert.deepEqual(leaks, []);

      const denied = async (
        method: "POST" | "PATCH" | "DELETE",
        path: string,
        payload?: object,
      ) => {
        const reply = await f.call(staff, method, path, payload, {
          "idempotency-key": uuidv7(),
        });
        assert.equal(reply.statusCode, 403, `${path}: ${reply.body}`);
      };
      await denied("POST", `/v1/orders/${order.id}/fulfill`, {
        version: 1,
        date: f.today,
        target: "sale",
        lines: [{ sourceLineId: order.id, qty: 1 }],
      });
      await denied("POST", "/v1/documents", {
        name: "note.pdf",
        kind: "bill",
        contentType: "application/pdf",
        sizeBytes: 1000,
        voucherId: theirs.id,
      });
      await denied("PATCH", `/v1/documents/${documentId}`, { folder: "x" });
      await denied("DELETE", `/v1/documents/${documentId}`);

      // Their own entries still show.
      const list = await f.call(staff, "GET", "/v1/vouchers");
      assert.ok(list.body.includes(mine.id), list.body.slice(0, 200));
    } finally {
      await f.close();
    }
  },
);
