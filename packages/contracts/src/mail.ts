import { z } from "zod";
import { Email, Id, IsoDate } from "./common";

// Email from the firm's own mailbox over SMTP (doc 37, T14) and the send log.

export const MailAddress = Email.max(254);
const Line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    // Header values: one line only.
    .regex(/^[^\r\n]*$/, "Use one line.");

export const SmtpSecurity = z.enum(["starttls", "ssl"]);

/** The mailbox form. `password` left out keeps the stored one. */
export const MailboxInput = z.object({
  host: Line(253)
    .min(1, "Enter the SMTP server, e.g. smtp.zoho.in.")
    .regex(/^[A-Za-z0-9.-]+$/, "Enter a server name such as smtp.zoho.in."),
  port: z
    .number()
    .int("Port is a number such as 587.")
    .min(1, "Port is a number such as 587.")
    .max(65535, "Port is a number such as 587."),
  security: SmtpSecurity,
  username: Line(254).min(1, "Enter the mailbox user name."),
  password: z.string().min(1).max(500).optional(),
  fromName: Line(100).min(1, "Enter the name people see."),
  fromAddress: MailAddress,
  replyTo: MailAddress.or(z.literal("")).optional(),
});

/** What the app sees. The password itself never leaves the server. */
export const MailboxView = z.object({
  configured: z.boolean(),
  host: z.string(),
  port: z.number().int(),
  security: SmtpSecurity,
  username: z.string(),
  passwordSet: z.boolean(),
  fromName: z.string(),
  fromAddress: z.string(),
  replyTo: z.string(),
  version: z.number().int(),
  /** false when the server has no MAIL_SECRET_KEY: nothing can be saved or sent. */
  available: z.boolean(),
});

export const MailTestInput = z.object({ to: MailAddress.optional() });

const Recipients = z
  .array(MailAddress)
  .min(1, "Enter an email address.")
  .max(5, "Send to at most 5 addresses.");

export const MailSendInput = z.object({
  to: Recipients,
  subject: Line(200).optional(),
  message: z.string().max(4000).optional(),
});

/** A party's statement of account for a period, as a PDF. */
export const StatementMailInput = MailSendInput.extend({
  periodFrom: IsoDate,
  periodTo: IsoDate,
});

export const MessageKind = z.enum(["voucher", "statement", "reminder", "test"]);
export const MessageChannel = z.enum(["email", "whatsapp"]);
export const MessageStatus = z.enum(["queued", "retrying", "sent", "failed"]);

/** A row of the send log and the reminder log. */
export const MessageLogRow = z.object({
  id: Id,
  kind: MessageKind,
  channel: MessageChannel,
  recipient: z.string(),
  subject: z.string(),
  voucherId: Id.nullable(),
  partyId: Id.nullable(),
  partyName: z.string().nullable(),
  status: MessageStatus,
  /** auth, connection, tls, rejected, temporary, attachment or unknown. */
  errorCategory: z.string().nullable(),
  attempts: z.number().int(),
  createdAt: z.string(),
  sentAt: z.string().nullable(),
});

export const MessageLogQuery = z.object({
  kind: MessageKind.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export type MailboxInput = z.infer<typeof MailboxInput>;
export type MailboxView = z.infer<typeof MailboxView>;
export type MailTestInput = z.infer<typeof MailTestInput>;
export type MailSendInput = z.infer<typeof MailSendInput>;
export type StatementMailInput = z.infer<typeof StatementMailInput>;
export type MessageLogRow = z.infer<typeof MessageLogRow>;
export type MessageLogQuery = z.infer<typeof MessageLogQuery>;
