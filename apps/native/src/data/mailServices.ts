import * as c from "@repo/contracts";
import { z } from "zod";
import type { Client } from "./client";
import { matchVersion } from "./masterServices";

/** Email from the firm's own mailbox (doc 37, T14) and the send log. */
export interface MailService {
  mailbox(): Promise<c.MailboxView>;
  saveMailbox(input: c.MailboxInput, version: number): Promise<c.MailboxView>;
  removeMailbox(version: number): Promise<void>;
  test(to?: string): Promise<void>;
  emailVoucher(id: string, input: c.MailSendInput): Promise<c.MessageLogRow>;
  emailStatement(
    partyId: string,
    input: c.StatementMailInput,
  ): Promise<c.MessageLogRow>;
  messages(kind?: c.MessageLogRow["kind"]): Promise<c.MessageLogRow[]>;
}

const Ok = z.object({ ok: z.literal(true) });
const Queued = z.object({ message: c.MessageLogRow });

export function mailServices({ request }: Client): MailService {
  return {
    mailbox: () => request("/settings/email", c.MailboxView),
    saveMailbox: (input, version) =>
      request("/settings/email", c.MailboxView, {
        method: "PUT",
        body: input,
        headers: matchVersion(version),
      }),
    removeMailbox: async (version) => {
      await request("/settings/email", Ok, {
        method: "DELETE",
        headers: matchVersion(version),
      });
    },
    test: async (to) => {
      await request("/settings/email/test", Ok, { body: to ? { to } : {} });
    },
    emailVoucher: async (id, input) =>
      (await request(`/vouchers/${id}/email`, Queued, { body: input })).message,
    emailStatement: async (partyId, input) =>
      (
        await request(`/parties/${partyId}/statement/email`, Queued, {
          body: input,
        })
      ).message,
    messages: (kind) =>
      request(
        `/messages${kind ? `?kind=${kind}` : ""}`,
        z.array(c.MessageLogRow),
      ),
  };
}

const needsServer = async (): Promise<never> => {
  throw new Error(
    "Sign in with a saved firm to send email from your own mailbox.",
  );
};

/** Demo books have no mailbox: the screens show, sending asks for a sign-in. */
export const demoMailService: MailService = {
  mailbox: async () => ({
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
    // The form shows; saving and sending say they need a signed-in firm.
    available: true,
  }),
  saveMailbox: needsServer,
  removeMailbox: needsServer,
  test: needsServer,
  emailVoucher: needsServer,
  emailStatement: needsServer,
  messages: async () => [],
};
