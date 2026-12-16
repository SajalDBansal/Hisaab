import {
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./auth";
import { moment, primaryId, stamps } from "./columns";

// Email from the firm's own mailbox (doc 37, T14) and reminder logs (T64).

export const smtpSecurity = pgEnum("smtp_security", ["starttls", "ssl"]);

/**
 * The firm's SMTP mailbox. `password_secret` is AES-256-GCM ciphertext made
 * with MAIL_SECRET_KEY; it is never sent to an app and never exported.
 */
export const firmMailboxes = pgTable("firm_mailboxes", {
  firmId: uuid("firm_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  host: text("host").notNull(),
  port: integer("port").notNull(),
  security: smtpSecurity("security").notNull(),
  username: text("username").notNull(),
  passwordSecret: text("password_secret").notNull(),
  fromName: text("from_name").notNull(),
  fromAddress: text("from_address").notNull(),
  replyTo: text("reply_to"),
  ...stamps,
});

export const messageKind = pgEnum("message_kind", [
  "voucher",
  "statement",
  "reminder",
  "test",
]);
export const messageChannel = pgEnum("message_channel", ["email", "whatsapp"]);
export const messageStatus = pgEnum("message_status", [
  "queued",
  "retrying",
  "sent",
  "failed",
]);

/**
 * One row per message sent or queued: the send log and the reminder log.
 * `dedupe_key` makes a send at most once: the request's idempotency key, or
 * `reminder:<party>:<date>` for automatic reminders.
 */
export const messageLog = pgTable(
  "message_log",
  {
    id: primaryId(),
    firmId: uuid("firm_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: messageKind("kind").notNull(),
    channel: messageChannel("channel").notNull().default("email"),
    dedupeKey: text("dedupe_key").notNull(),
    recipient: text("recipient").notNull(),
    subject: text("subject").notNull().default(""),
    // What to send: the entry, or the party and statement period.
    voucherId: uuid("voucher_id"),
    partyId: uuid("party_id"),
    periodFrom: text("period_from"),
    periodTo: text("period_to"),
    message: text("message"),
    status: messageStatus("status").notNull().default("queued"),
    // A category such as "auth" or "connection", never the server's text.
    errorCategory: text("error_category"),
    attempts: integer("attempts").notNull().default(0),
    createdBy: uuid("created_by"),
    sentAt: moment("sent_at"),
    ...stamps,
  },
  (t) => [
    uniqueIndex("message_log_dedupe_idx").on(t.firmId, t.dedupeKey),
    index("message_log_firm_idx").on(t.firmId, t.createdAt),
  ],
);
