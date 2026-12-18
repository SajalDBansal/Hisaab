/**
 * Email from the firm's own mailbox (doc 37, T14) and automatic reminders by
 * email (T64): subjects, bodies, who gets an automatic reminder, and what an
 * SMTP failure means. Pure, so the API, the worker and the tests agree.
 */
import type { Bill } from "../accounting/bills";
import type { ReminderDue } from "../accounting/reminders";
import { formatDate } from "../dates";
import { formatINR } from "../money";
import type { Firm, ISODate, Paise, Party } from "../types";
import { reminderText } from "./messages";

/** One automatic reminder per party per day, however often the scan runs. */
export const reminderDedupeKey = (partyId: string, asOf: ISODate) =>
  `reminder:${partyId}:${asOf}`;

export function reminderMail(input: {
  firm: Firm;
  partyName: string;
  balance: Paise;
  openBills: Bill[];
  upiId?: string;
}) {
  return {
    subject: `Payment reminder from ${input.firm.name}: ${formatINR(input.balance)} pending`,
    text: reminderText(input),
  };
}

export function statementMail(input: {
  firm: Pick<Firm, "name">;
  partyName: string;
  from: ISODate;
  to: ISODate;
}) {
  const period = `${formatDate(input.from)} to ${formatDate(input.to)}`;
  return {
    subject: `Statement of account ${period} from ${input.firm.name}`,
    text: `Namaste ${input.partyName},\n\nPlease find attached your statement of account with ${input.firm.name} for ${period}.\n\nThank you!`,
  };
}

export type ReminderSkip = "no-email" | "opted-out";

/**
 * Which due reminders go out by email: parties that have an email address
 * and have not opted out of automatic reminders.
 */
export function emailReminderTargets(
  due: ReminderDue[],
  parties: Pick<Party, "id" | "email" | "autoReminders">[],
) {
  const byId = new Map(parties.map((p) => [p.id, p]));
  const send: { due: ReminderDue; email: string }[] = [];
  const skipped: { partyId: string; reason: ReminderSkip }[] = [];
  for (const d of due) {
    const party = byId.get(d.partyId);
    if (party?.autoReminders === false)
      skipped.push({ partyId: d.partyId, reason: "opted-out" });
    else if (!party?.email?.trim())
      skipped.push({ partyId: d.partyId, reason: "no-email" });
    else send.push({ due: d, email: party.email.trim() });
  }
  return { send, skipped };
}

export type MailErrorCategory =
  | "auth"
  | "connection"
  | "tls"
  | "rejected"
  | "temporary"
  | "attachment"
  /** No mailbox (or no server key) when the worker came to send it. */
  | "setup"
  | "unknown";

/**
 * What an SMTP failure means, from the error's code and the server's reply
 * code only (never its text, which can echo addresses or secrets). `retry`:
 * worth trying again later; a wrong password or a refused address is not.
 */
export function mailErrorCategory(error: {
  code?: unknown;
  responseCode?: unknown;
}): { category: MailErrorCategory; retry: boolean } {
  const code = typeof error.code === "string" ? error.code : "";
  const reply = typeof error.responseCode === "number" ? error.responseCode : 0;
  if (code === "EAUTH" || reply === 535 || reply === 534)
    return { category: "auth", retry: false };
  if (code === "ETLS" || /CERT|SSL|TLS/.test(code))
    return { category: "tls", retry: false };
  if (reply >= 500) return { category: "rejected", retry: false };
  if (reply >= 400) return { category: "temporary", retry: true };
  if (
    ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ECONNREFUSED"].includes(
      code,
    )
  )
    return { category: "connection", retry: true };
  return { category: "unknown", retry: true };
}

/** What each category tells the person reading the send log. */
export const MAIL_ERROR_TEXT: Record<MailErrorCategory, string> = {
  auth: "The mailbox refused the user name or password.",
  connection: "Couldn't reach the mail server.",
  tls: "The secure connection failed. Check the port and security setting.",
  rejected: "The mail server refused the message or the address.",
  temporary: "The mail server asked to try again later.",
  attachment: "The PDF couldn't be made.",
  setup: "Email isn't set up for this firm.",
  unknown: "The email couldn't be sent.",
};

type MailServer = {
  host: string;
  port: number;
  security: string;
  username: string;
};

/** A saved password only goes to the server and login it was typed for. */
export const mailServerChanged = (saved: MailServer, next: MailServer) =>
  saved.host.toLowerCase() !== next.host.toLowerCase() ||
  saved.port !== next.port ||
  saved.security !== next.security ||
  saved.username !== next.username;

export const MAIL_PASSWORD_AGAIN =
  "Enter the password again: the server or user name changed.";
