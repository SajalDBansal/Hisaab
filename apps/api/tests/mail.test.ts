import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  DEVELOPMENT_RECOVERY_EPOCH,
  RECOVERY_EPOCH_HEADER,
  newRequestId,
} from "@repo/contracts";
import { dueReminders } from "@repo/core";
import { and, eq } from "drizzle-orm";
import { createDb, schema } from "@repo/backend/db/client";
import { createMemoryJobs } from "@repo/backend/jobs/queues";
import {
  deliverMessage,
  queueReminderEmails,
  RetryLater,
} from "@repo/backend/modules/mail/mail.service";
import { openSecret } from "@repo/backend/modules/mail/secret";
import {
  checkSmtpTarget,
  memoryTransport,
} from "@repo/backend/modules/mail/transport";
import { notificationsRepo } from "@repo/backend/modules/notifications/notifications.repo";
import { buildApp } from "../src/app";
import { memorySender } from "../src/lib/email";
import { fakeStorage } from "../src/lib/storage";

test("mail: SMTP targets from user input stay public outside development", async () => {
  const strict = { allowInternal: false };
  for (const host of [
    "localhost",
    "127.0.0.1",
    "10.1.2.3",
    "192.168.1.5",
    "169.254.169.254",
    "mail.internal",
    "::1",
  ])
    await assert.rejects(checkSmtpTarget(host, 587, strict), /server name/);
  await assert.rejects(checkSmtpTarget("8.8.8.8", 8080, strict), /mail port/);
  assert.equal(await checkSmtpTarget("8.8.8.8", 587, strict), "8.8.8.8");
  // Development may use a mail catcher on this machine.
  assert.equal(
    await checkSmtpTarget("localhost", 1025, { allowInternal: true }),
    "localhost",
  );
});

// Only the explicitly supplied disposable database; never .env.
test(
  "mail: mailbox, test email, emailed bills and statements, send log, reminder emails",
  { skip: !process.env.HISAAB_DATA_TEST_URL, timeout: 180_000 },
  async () => {
    const databaseUrl = process.env.HISAAB_DATA_TEST_URL;
    assert.ok(databaseUrl);
    const url = new URL(databaseUrl);
    assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
    assert.match(url.pathname, /^\/hardening_data(_[a-z0-9]+)?$/);
    const { db, pool } = createDb(url.toString(), { workload: "maintenance" });
    const mail = memorySender();
    const smtp = memoryTransport();
    const jobs = createMemoryJobs();
    const keyText = randomBytes(32).toString("base64");
    const key = Buffer.from(keyText, "base64");
    const app = await buildApp({
      db,
      email: mail.sender,
      storage: fakeStorage(),
      jobs,
      mailTransport: smtp.transport,
      env: {
        NODE_ENV: "test",
        LOG_LEVEL: "silent",
        BETTER_AUTH_SECRET: "mail-fixture-only-secret-not-for-real-users-xx",
        BETTER_AUTH_URL: "http://localhost:3000",
        TRUSTED_ORIGINS: ["http://localhost:8081"],
        SENTRY_TRACES_SAMPLE_RATE: 0,
        MAIL_SECRET_KEY: keyText,
      },
    });
    const tag = randomUUID().slice(0, 8);
    const headers = {
      origin: "http://localhost:8081",
      [RECOVERY_EPOCH_HEADER]: DEVELOPMENT_RECOVERY_EPOCH,
    };
    try {
      const email = `mail-${tag}@example.invalid`;
      const signup = await app.inject({
        method: "POST",
        url: "/api/auth/sign-up/email",
        headers,
        payload: {
          name: "Mail",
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
        method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
        path: string,
        payload?: object,
        extra: Record<string, string> = {},
      ) =>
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
            ...extra,
          },
          payload,
        });
      const ok = async <T>(
        method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
        path: string,
        payload?: object,
        extra?: Record<string, string>,
      ) => {
        const reply = await call(method, path, payload, extra);
        assert.ok(
          reply.statusCode < 300,
          `${path}: ${reply.statusCode} ${reply.body}`,
        );
        return reply.json<T>();
      };
      const firm = await ok<{ id: string }>("POST", "/v1/firms", {
        name: `Mail ${tag}`,
        city: "Delhi",
        stateCode: "07",
        gstin: "07AAAAA0000A1Z4",
        gstRegistration: "regular",
      });
      firmId = firm.id;
      const party = (name: string, extra: object) =>
        ok<{ id: string; email?: string; autoReminders?: boolean }>(
          "POST",
          "/v1/parties",
          {
            name: `${name} ${tag}`,
            type: "customer",
            phone: "",
            city: "Delhi",
            stateCode: "07",
            gstin: "",
            creditDays: 0,
            creditLimit: 0,
            openingBalance: 50_000,
            ...extra,
          },
        );
      const gupta = await party("Gupta", { email: "gupta@example.invalid" });
      assert.equal(gupta.email, "gupta@example.invalid");
      const optedOut = await party("Optout", {
        email: "optout@example.invalid",
        autoReminders: false,
      });
      assert.equal(optedOut.autoReminders, false);
      const noEmail = await party("Noemail", {});
      assert.equal(noEmail.email, undefined);
      const bad = await call("POST", "/v1/parties", {
        name: `Bad ${tag}`,
        type: "customer",
        phone: "",
        city: "",
        stateCode: "07",
        creditDays: 0,
        creditLimit: 0,
        openingBalance: 0,
        email: "nope",
      });
      assert.equal(bad.statusCode, 400);

      const item = await ok<{ id: string }>("POST", "/v1/items", {
        name: `Widget ${tag}`,
        code: "",
        hsn: "1001",
        group: "",
        taxType: "taxable",
        gstRate: 18,
        unit: "Nos",
        purchasePrice: 100,
        salePrice: 100,
        mrp: 0,
        reorderLevel: 0,
        openingStock: 0,
      });
      const today = new Date().toISOString().slice(0, 10);
      const estimate = await ok<{ id: string; number: string }>(
        "POST",
        "/v1/orders/estimate",
        {
          date: today,
          partyId: gupta.id,
          charges: [],
          lines: [{ itemId: item.id, qty: 2, rate: 10_000, gstRate: 18 }],
        },
      );

      // No mailbox yet: nothing is queued and the app is told to set it up.
      const view0 = await ok<{ configured: boolean; available: boolean }>(
        "GET",
        "/v1/settings/email",
      );
      assert.deepEqual([view0.configured, view0.available], [false, true]);
      const early = await call("POST", `/v1/vouchers/${estimate.id}/email`, {
        to: ["gupta@example.invalid"],
      });
      assert.equal(early.statusCode, 409);
      assert.equal(early.json().error.code, "MAILBOX_NOT_SET");
      assert.equal(jobs.added.length, 0);

      // Save the mailbox: the password is sealed and never returned.
      const mailbox = {
        host: "smtp.example.invalid",
        port: 587,
        security: "starttls",
        username: "accounts@example.invalid",
        password: "app-password-123",
        fromName: "Mail Traders",
        fromAddress: "accounts@example.invalid",
        replyTo: "",
      };
      assert.equal(
        (
          await call(
            "PUT",
            "/v1/settings/email",
            {
              ...mailbox,
              password: undefined,
            },
            { "if-match": "0" },
          )
        ).statusCode,
        400,
      );
      const saved = await call("PUT", "/v1/settings/email", mailbox, {
        "if-match": "0",
      });
      assert.equal(saved.statusCode, 200, saved.body);
      assert.ok(!saved.body.includes("app-password-123"));
      assert.equal(saved.json().passwordSet, true);
      const [stored] = await db
        .select()
        .from(schema.firmMailboxes)
        .where(eq(schema.firmMailboxes.firmId, firmId));
      assert.ok(stored);
      assert.ok(!stored.passwordSecret.includes("app-password"));
      assert.equal(
        openSecret(key, firmId, stored.passwordSecret),
        "app-password-123",
      );
      // The sealed value is bound to its firm.
      assert.throws(() => openSecret(key, randomUUID(), stored.passwordSecret));
      // Keep the password when it is left out; a stale version is refused.
      const kept = await call(
        "PUT",
        "/v1/settings/email",
        { ...mailbox, password: undefined, fromName: "Mail Traders Pvt" },
        { "if-match": "1" },
      );
      assert.equal(kept.statusCode, 200, kept.body);
      assert.equal(
        (await call("PUT", "/v1/settings/email", mailbox, { "if-match": "1" }))
          .statusCode,
        409,
      );
      // The saved password never goes to another server or login.
      for (const change of [
        { host: "smtp.elsewhere.invalid" },
        { port: 465 },
        { security: "ssl" },
        { username: "other@example.invalid" },
      ]) {
        const moved = await call(
          "PUT",
          "/v1/settings/email",
          { ...mailbox, ...change, password: undefined },
          { "if-match": "2" },
        );
        assert.equal(moved.statusCode, 400, JSON.stringify(change));
        assert.match(moved.body, /Enter the password again/);
      }
      const view = await ok<{ version: number; fromName: string }>(
        "GET",
        "/v1/settings/email",
      );
      assert.equal(view.fromName, "Mail Traders Pvt");
      assert.ok(!JSON.stringify(view).includes('password":"'));

      // Test email goes straight through the (fake) mailbox.
      await ok("POST", "/v1/settings/email/test", {});
      assert.equal(smtp.sent.length, 1);
      assert.equal(smtp.sent[0]?.config.password, "app-password-123");
      assert.deepEqual(smtp.sent[0]?.mail.to, [email]);
      smtp.state.fail = { code: "EAUTH", responseCode: 535 };
      const refused = await call("POST", "/v1/settings/email/test", {});
      assert.equal(refused.statusCode, 422);
      assert.equal(refused.json().error.code, "MAIL_FAILED");
      assert.ok(!refused.body.includes("app-password"));
      smtp.state.fail = undefined;

      // Email a bill: queued once per idempotency key, then sent by the worker.
      const key1 = newRequestId(randomUUID());
      const send = (k: string) =>
        call(
          "POST",
          `/v1/vouchers/${estimate.id}/email`,
          { to: ["gupta@example.invalid"], message: "Please see attached." },
          { "idempotency-key": k },
        );
      const first = await send(key1);
      assert.equal(first.statusCode, 202, first.body);
      const again = await send(key1);
      assert.equal(again.json().message.id, first.json().message.id);
      const sendJobs = jobs.added.filter((j) => j.queue === "messages");
      assert.equal(sendJobs.length, 1);
      const messageId = first.json().message.id as string;
      assert.match(first.json().message.subject, new RegExp(estimate.number));

      const renders: string[] = [];
      const render = async (html: string) => {
        renders.push(html);
        return Buffer.from("%PDF-fake");
      };
      // A connection failure is retried; the log says so without any text.
      smtp.state.fail = { code: "ECONNECTION" };
      await assert.rejects(
        deliverMessage(
          db,
          { key, transport: smtp.transport, render },
          messageId,
          false,
        ),
        RetryLater,
      );
      let log = await ok<{ status: string; errorCategory: string }[]>(
        "GET",
        "/v1/messages?kind=voucher",
      );
      assert.deepEqual(
        [log[0]?.status, log[0]?.errorCategory],
        ["retrying", "connection"],
      );
      smtp.state.fail = undefined;
      const sentBefore = smtp.sent.length;
      assert.deepEqual(
        await deliverMessage(
          db,
          { key, transport: smtp.transport, render },
          messageId,
          false,
        ),
        { status: "sent" },
      );
      // A repeated job never sends again.
      assert.deepEqual(
        await deliverMessage(
          db,
          { key, transport: smtp.transport, render },
          messageId,
          false,
        ),
        { status: "skipped" },
      );
      assert.equal(smtp.sent.length, sentBefore + 1);
      const out = smtp.sent.at(-1)?.mail;
      assert.equal(out.attachments?.length, 1);
      assert.match(out.attachments?.[0]?.filename, /\.pdf$/);
      assert.equal(out.text, "Please see attached.");
      assert.equal(out.from.name, "Mail Traders Pvt");
      assert.ok(renders.at(-1)?.includes(estimate.number));
      log = await ok("GET", "/v1/messages?kind=voucher");
      assert.equal(log[0]?.status, "sent");

      // Statement of account, and a permanent failure on the last try.
      const statement = await call(
        "POST",
        `/v1/parties/${gupta.id}/statement/email`,
        {
          to: ["gupta@example.invalid"],
          periodFrom: today,
          periodTo: today,
        },
      );
      assert.equal(statement.statusCode, 202, statement.body);
      smtp.state.fail = { code: "EENVELOPE", responseCode: 550 };
      assert.deepEqual(
        await deliverMessage(
          db,
          { key, transport: smtp.transport, render },
          statement.json().message.id,
          false,
        ),
        { status: "failed", category: "rejected" },
      );
      smtp.state.fail = undefined;
      assert.ok(renders.at(-1)?.includes("Statement of account"));

      // Reminder emails: due parties with an email, not opted out, once a day.
      await ok("PATCH", "/v1/settings/reminders", {
        emailEnabled: true,
        attachStatement: false,
      });
      const settings = await ok<{ emailEnabled: boolean; enabled: boolean }>(
        "GET",
        "/v1/settings/reminders",
      );
      assert.deepEqual([settings.enabled, settings.emailEnabled], [true, true]);
      const books = await notificationsRepo.books(db, firmId);
      const due = dueReminders(
        books.parties,
        books.vouchers,
        books.reminders,
        today,
        books.remindedOn,
      );
      assert.ok(due.some((d) => d.partyId === gupta.id));
      const runs = await Promise.all([
        queueReminderEmails(db, jobs, firmId, due, today),
        queueReminderEmails(db, jobs, firmId, due, today),
      ]);
      assert.equal(runs[0].queued + runs[1].queued, 1);
      assert.equal(runs[0].skipped, 2);
      const reminders = await db
        .select()
        .from(schema.messageLog)
        .where(
          and(
            eq(schema.messageLog.firmId, firmId),
            eq(schema.messageLog.kind, "reminder"),
          ),
        );
      assert.equal(reminders.length, 1);
      assert.equal(reminders[0]?.partyId, gupta.id);
      assert.match(reminders[0]?.message ?? "", /pending/);
      assert.deepEqual(
        await deliverMessage(
          db,
          { key, transport: smtp.transport },
          reminders[0]?.id,
          true,
        ),
        { status: "sent" },
      );
      assert.equal(smtp.sent.at(-1)?.mail.attachments, undefined);
      // Sending moved the party's last reminder date, so today it is not due again.
      const after = await notificationsRepo.books(db, firmId);
      assert.equal(after.remindedOn[gupta.id], today);

      // A WhatsApp reminder the person confirms joins the reminder log.
      await ok("POST", `/v1/parties/${noEmail.id}/reminders`);
      const reminderLog = await ok<
        { channel: string; partyName: string; status: string }[]
      >("GET", "/v1/messages?kind=reminder");
      assert.deepEqual(reminderLog.map((r) => r.channel).sort(), [
        "email",
        "whatsapp",
      ]);
      assert.ok(reminderLog.every((r) => r.status === "sent" && r.partyName));

      // Removing the mailbox stops sending; the worker logs a setup failure.
      await ok("DELETE", "/v1/settings/email", undefined, {
        "if-match": String(view.version),
      });
      const late = await call("POST", `/v1/vouchers/${estimate.id}/email`, {
        to: ["gupta@example.invalid"],
      });
      assert.equal(late.statusCode, 409);
    } finally {
      await app.close();
      await pool.end();
    }
  },
);
