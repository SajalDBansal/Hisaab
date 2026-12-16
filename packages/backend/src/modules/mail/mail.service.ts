/**
 * Email from the firm's own mailbox (doc 37, T14) and automatic reminders by
 * email (T64). The API saves the mailbox and queues messages; the worker
 * makes the PDFs and sends them, with retries, writing each outcome to the
 * message log. Secrets: the password is sealed (./secret) and only opened
 * here, just before a send; it is never logged, returned or exported.
 */
import {
  buildReport,
  collectionBills,
  emailReminderTargets,
  financialYear,
  MAIL_PASSWORD_AGAIN,
  mailErrorCategory,
  mailServerChanged,
  openBills,
  reminderDedupeKey,
  reminderMail,
  statementHtml,
  type MailErrorCategory,
  type ReminderDue,
} from "@repo/core";
import type { MailboxInput, MailboxView } from "@repo/contracts";
import { and, desc, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { schema, type Db } from "../../db/client";
import type { JobQueueClient } from "../../jobs/queues";
import { AppError } from "../../lib/app-error";
import { invalidFields } from "../masters/shared";
import { loadReportSnapshot } from "../reports/books";
import { printVoucher } from "../vouchers/print";
import { openSecret, sealSecret } from "./secret";
import type { MailTransport, OutgoingMail, SmtpConfig } from "./transport";

const { firmMailboxes, messageLog } = schema;
type MailboxRow = typeof firmMailboxes.$inferSelect;
export type MessageRow = typeof messageLog.$inferSelect;

export const NOT_SET_UP = () =>
  new AppError(
    "MAILBOX_NOT_SET",
    "Set up email in Settings → Email first.",
    409,
  );

export const mailUnavailable = () =>
  new AppError(
    "MAIL_UNAVAILABLE",
    "Email isn't available on this server yet (MAIL_SECRET_KEY is not set).",
    503,
  );

export async function loadMailbox(db: Db, firmId: string) {
  const [row] = await db
    .select()
    .from(firmMailboxes)
    .where(eq(firmMailboxes.firmId, firmId));
  return row;
}

export function mailboxView(
  row: MailboxRow | undefined,
  available: boolean,
): MailboxView {
  return row
    ? {
        configured: true,
        host: row.host,
        port: row.port,
        security: row.security,
        username: row.username,
        passwordSet: true,
        fromName: row.fromName,
        fromAddress: row.fromAddress,
        replyTo: row.replyTo ?? "",
        version: row.version,
        available,
      }
    : {
        configured: false,
        host: "",
        port: 587,
        security: "starttls",
        username: "",
        passwordSet: false,
        fromName: "",
        fromAddress: "",
        replyTo: "",
        version: 0,
        available,
      };
}

/** Save the mailbox; `version` 0 creates it. A left-out password keeps the stored one. */
export async function saveMailbox(
  db: Db,
  key: Buffer,
  firmId: string,
  input: MailboxInput,
  version: number,
) {
  const values = {
    host: input.host.toLowerCase(),
    port: input.port,
    security: input.security,
    username: input.username,
    fromName: input.fromName,
    fromAddress: input.fromAddress,
    replyTo: input.replyTo || null,
    ...(input.password
      ? { passwordSecret: sealSecret(key, firmId, input.password) }
      : {}),
  };
  if (version === 0) {
    if (!values.passwordSecret)
      throw invalidFields({
        password: "Enter the mailbox password.",
      }) as AppError;
    const [row] = await db
      .insert(firmMailboxes)
      .values({ firmId, ...values, passwordSecret: values.passwordSecret })
      .onConflictDoNothing()
      .returning();
    if (!row) throw editedElsewhere();
    return row;
  }
  if (!values.passwordSecret) {
    const saved = await loadMailbox(db, firmId);
    // Else anyone with the settings right could send it to a server of theirs.
    if (saved && mailServerChanged(saved, values))
      throw invalidFields({ password: MAIL_PASSWORD_AGAIN }) as AppError;
  }
  const [row] = await db
    .update(firmMailboxes)
    .set({ ...values, version: version + 1 })
    .where(
      and(eq(firmMailboxes.firmId, firmId), eq(firmMailboxes.version, version)),
    )
    .returning();
  if (!row) throw editedElsewhere();
  return row;
}

const editedElsewhere = () =>
  new AppError(
    "VERSION_CONFLICT",
    "Someone else changed the email settings. Reload and try again.",
    409,
  );

export async function removeMailbox(db: Db, firmId: string, version: number) {
  const rows = await db
    .delete(firmMailboxes)
    .where(
      and(eq(firmMailboxes.firmId, firmId), eq(firmMailboxes.version, version)),
    )
    .returning({ firmId: firmMailboxes.firmId });
  if (!rows.length) throw editedElsewhere();
}

export function smtpConfig(key: Buffer, row: MailboxRow): SmtpConfig {
  return {
    host: row.host,
    port: row.port,
    security: row.security,
    username: row.username,
    password: openSecret(key, row.firmId, row.passwordSecret),
  };
}

const fromOf = (row: MailboxRow) => ({
  from: { name: row.fromName, address: row.fromAddress },
  ...(row.replyTo ? { replyTo: row.replyTo } : {}),
});

/** A send failure as the log keeps it: the category only, never the text. */
export function failureOf(error: unknown) {
  return mailErrorCategory(
    (error ?? {}) as { code?: unknown; responseCode?: unknown },
  );
}

/** "Send test email": straight from the API, so the person sees the answer now. */
export async function sendTestMail(
  db: Db,
  deps: { key: Buffer; transport: MailTransport },
  firmId: string,
  to: string,
  userId: string,
) {
  const box = await loadMailbox(db, firmId);
  if (!box) throw NOT_SET_UP();
  const [firm] = await db
    .select({ name: schema.organization.name })
    .from(schema.organization)
    .where(eq(schema.organization.id, firmId));
  const subject = `Test email from ${firm?.name ?? "Hisaab"}`;
  const log = {
    id: uuidv7(),
    firmId,
    kind: "test" as const,
    dedupeKey: `test:${uuidv7()}`,
    recipient: to,
    subject,
    createdBy: userId,
    attempts: 1,
  };
  try {
    await deps.transport.send(smtpConfig(deps.key, box), {
      ...fromOf(box),
      to: [to],
      subject,
      text: "Your mailbox is set up in Hisaab. Bills, statements and reminders will be sent from this address.",
    });
  } catch (error) {
    const { category } = failureOf(error);
    await db
      .insert(messageLog)
      .values({ ...log, status: "failed", errorCategory: category });
    return { ok: false as const, category };
  }
  await db
    .insert(messageLog)
    .values({ ...log, status: "sent", sentAt: new Date() });
  return { ok: true as const };
}

export type NewMessage = Omit<
  typeof messageLog.$inferInsert,
  "id" | "status" | "attempts"
>;

/**
 * Queue one message, at most once per `dedupeKey`: a repeated request (or a
 * second reminder scan) finds the first row. The job id comes from the row,
 * so a message has one job however often this runs.
 */
export async function queueMessage(
  db: Db,
  jobs: JobQueueClient,
  message: NewMessage,
) {
  const [created] = await db
    .insert(messageLog)
    .values({ ...message, id: uuidv7() })
    .onConflictDoNothing({ target: [messageLog.firmId, messageLog.dedupeKey] })
    .returning();
  const row =
    created ??
    (
      await db
        .select()
        .from(messageLog)
        .where(
          and(
            eq(messageLog.firmId, message.firmId),
            eq(messageLog.dedupeKey, message.dedupeKey),
          ),
        )
    )[0];
  if (!row) throw new Error("The queued message disappeared.");
  if (row.status === "queued" || row.status === "retrying")
    await jobs.add("messages", {
      kind: "send-email",
      firmId: row.firmId,
      messageId: row.id,
    });
  return { row, created: !!created };
}

export async function listMessages(
  db: Db,
  firmId: string,
  query: { kind?: MessageRow["kind"]; limit: number },
  /** Only messages this member sent. */
  sentBy?: string,
) {
  const rows = await db
    .select({ log: messageLog, partyName: schema.parties.name })
    .from(messageLog)
    .leftJoin(schema.parties, eq(schema.parties.id, messageLog.partyId))
    .where(
      and(
        eq(messageLog.firmId, firmId),
        query.kind ? eq(messageLog.kind, query.kind) : undefined,
        sentBy ? eq(messageLog.createdBy, sentBy) : undefined,
      ),
    )
    .orderBy(desc(messageLog.createdAt), desc(messageLog.id))
    .limit(query.limit);
  return rows.map(({ log, partyName }) => messageView(log, partyName));
}

export const messageView = (log: MessageRow, partyName: string | null) => ({
  id: log.id,
  kind: log.kind,
  channel: log.channel,
  recipient: log.recipient,
  subject: log.subject,
  voucherId: log.voucherId,
  partyId: log.partyId,
  partyName,
  status: log.status,
  errorCategory: log.errorCategory,
  attempts: log.attempts,
  createdAt: log.createdAt.toISOString(),
  sentAt: log.sentAt?.toISOString() ?? null,
});

/** The party's statement of account for a period, as the app prints it. */
export async function statementDocument(
  db: Db,
  firmId: string,
  partyId: string,
  from: string,
  to: string,
) {
  const books = await loadReportSnapshot(db, firmId, { includeDeleted: true });
  const party = books.parties.find((p) => p.id === partyId);
  if (!party) throw new AppError("NOT_FOUND", "This party was not found.", 404);
  const doc = buildReport(
    { ...books, costs: false },
    {
      report: "general-ledger",
      tax: "all",
      from,
      to,
      accountKey: `party:${partyId}`,
      includeNarration: false,
      includeZeroBalances: true,
    },
  );
  return {
    party,
    firm: books.firm,
    html: statementHtml({ doc, firm: books.firm, party, from, to }),
    fileName: `Statement ${party.name.replace(/[^A-Za-z0-9]+/g, " ").trim()} ${from} to ${to}.pdf`,
  };
}

/** Which thermal roll a printed voucher asks for; none = A4. */
export const rollOf = (html: string) =>
  (/<meta name="hisaab-roll" content="(80mm|58mm)"/.exec(html)?.[1] ??
    (/width=340/.test(html) ? "80mm" : undefined)) as
    "80mm" | "58mm" | undefined;

export type Renderer = (
  html: string,
  roll?: "80mm" | "58mm",
) => Promise<Buffer>;

class AttachmentError extends Error {}

async function attachmentsOf(
  db: Db,
  row: MessageRow,
  render: Renderer | undefined,
  attachStatement: boolean,
): Promise<OutgoingMail["attachments"]> {
  const pdf = async (html: string, filename: string) => {
    if (!render) throw new AttachmentError("PDF rendering is not configured.");
    try {
      return { filename, content: await render(html, rollOf(html)) };
    } catch {
      throw new AttachmentError("The PDF couldn't be made.");
    }
  };
  if (row.kind === "voucher" && row.voucherId) {
    const printable = await printVoucher(db, row.firmId, row.voucherId);
    return [await pdf(printable.html, printable.fileName)];
  }
  if (
    (row.kind === "statement" ||
      (row.kind === "reminder" && attachStatement)) &&
    row.partyId &&
    row.periodFrom &&
    row.periodTo
  ) {
    const s = await statementDocument(
      db,
      row.firmId,
      row.partyId,
      row.periodFrom,
      row.periodTo,
    );
    return [await pdf(s.html, s.fileName)];
  }
  return undefined;
}

export type DeliverResult =
  | { status: "sent" | "skipped" }
  | { status: "failed" | "retrying"; category: MailErrorCategory };

/** Thrown so the queue tries again later (with backoff). */
export class RetryLater extends Error {}

/**
 * Send one queued message (the worker's job). Safe to repeat: a sent row is
 * never sent again. `final`: this is the queue's last attempt, so a failure
 * that could pass later is recorded as failed instead of retrying.
 */
export async function deliverMessage(
  db: Db,
  deps: {
    key?: Buffer;
    transport?: MailTransport;
    render?: Renderer;
  },
  messageId: string,
  final: boolean,
): Promise<DeliverResult> {
  const [row] = await db
    .select()
    .from(messageLog)
    .where(eq(messageLog.id, messageId));
  if (!row || row.status === "sent" || row.status === "failed")
    return { status: "skipped" };
  const record = async (
    status: "sent" | "failed" | "retrying",
    errorCategory: string | null,
  ) =>
    db
      .update(messageLog)
      .set({
        status,
        errorCategory,
        attempts: row.attempts + 1,
        version: row.version + 1,
        ...(status === "sent" ? { sentAt: new Date() } : {}),
      })
      .where(eq(messageLog.id, row.id));
  const box = await loadMailbox(db, row.firmId);
  if (!box || !deps.key || !deps.transport) {
    await record("failed", "setup");
    return { status: "failed", category: "setup" };
  }
  let attachments: OutgoingMail["attachments"];
  try {
    const [settings] =
      row.kind === "reminder"
        ? await db
            .select({ attach: schema.reminderSettings.attachStatement })
            .from(schema.reminderSettings)
            .where(eq(schema.reminderSettings.firmId, row.firmId))
        : [];
    attachments = await attachmentsOf(db, row, deps.render, !!settings?.attach);
  } catch (error) {
    if (!(error instanceof AttachmentError) && !(error instanceof AppError))
      throw error;
    const retry = error instanceof AttachmentError && !final;
    await record(retry ? "retrying" : "failed", "attachment");
    if (retry) throw new RetryLater("attachment");
    return { status: "failed", category: "attachment" };
  }
  try {
    await deps.transport.send(smtpConfig(deps.key, box), {
      ...fromOf(box),
      to: row.recipient.split(",").map((a) => a.trim()),
      subject: row.subject,
      text: row.message ?? "",
      attachments,
    });
  } catch (error) {
    const { category, retry } = failureOf(error);
    const again = retry && !final;
    await record(again ? "retrying" : "failed", category);
    if (again) throw new RetryLater(category);
    return { status: "failed", category };
  }
  await record("sent", null);
  // A reminder moves the party's "last reminded" date, which the repeat rule reads.
  if (row.kind === "reminder" && row.partyId) {
    const sentOn = row.dedupeKey.slice(-10);
    await db
      .insert(schema.remindersSent)
      .values({ firmId: row.firmId, partyId: row.partyId, sentOn })
      .onConflictDoUpdate({
        target: [schema.remindersSent.firmId, schema.remindersSent.partyId],
        set: { sentOn },
      });
  }
  return { status: "sent" };
}

/**
 * Automatic reminders by email (T64): for the reminders due today, queue one
 * email per party that has an address and has not opted out. The dedupe key
 * is the party and the day, so retries and a second worker send nothing twice.
 */
export async function queueReminderEmails(
  db: Db,
  jobs: JobQueueClient,
  firmId: string,
  due: ReminderDue[],
  asOf: string,
) {
  if (!due.length) return { queued: 0, skipped: 0 };
  if (!(await loadMailbox(db, firmId))) return { queued: 0, skipped: 0 };
  const books = await loadReportSnapshot(db, firmId);
  const { send, skipped } = emailReminderTargets(due, books.parties);
  const fy = financialYear(asOf);
  let queued = 0;
  for (const { due: d, email } of send) {
    const party = books.parties.find((p) => p.id === d.partyId);
    if (!party) continue;
    const mail = reminderMail({
      firm: books.firm,
      partyName: party.name,
      balance: d.pending,
      openBills: openBills(collectionBills(party, books.vouchers, asOf)),
      upiId: books.invoiceSettings.bankAccount?.upiId,
    });
    const from = fy.start < books.firm.fyStart ? books.firm.fyStart : fy.start;
    const result = await queueMessage(db, jobs, {
      firmId,
      kind: "reminder",
      dedupeKey: reminderDedupeKey(d.partyId, asOf),
      recipient: email,
      subject: mail.subject,
      message: mail.text,
      partyId: d.partyId,
      periodFrom: from,
      periodTo: asOf,
    });
    if (result.created) queued += 1;
  }
  return { queued, skipped: skipped.length };
}
