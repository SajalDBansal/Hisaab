import {
  IdParams,
  MailSendInput,
  MailTestInput,
  MailboxInput,
  MailboxView,
  MessageLogQuery,
  MessageLogRow,
  StatementMailInput,
} from "@repo/contracts";
import { MAIL_ERROR_TEXT, statementMail } from "@repo/core";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { schema, type Db } from "@repo/backend/db/client";
import { AppError } from "@repo/backend/lib/app-error";
import {
  expectedVersion,
  invalidFields,
} from "@repo/backend/modules/masters/shared";
import {
  NOT_SET_UP,
  listMessages,
  loadMailbox,
  mailUnavailable,
  mailboxView,
  messageView,
  queueMessage,
  removeMailbox,
  saveMailbox,
  sendTestMail,
  statementDocument,
} from "@repo/backend/modules/mail/mail.service";
import {
  SmtpTargetError,
  checkSmtpTarget,
  type MailTransport,
} from "@repo/backend/modules/mail/transport";
import { printVoucher } from "@repo/backend/modules/vouchers/print";
import { canReadBooks, requireVoucherRead } from "../../lib/read-permissions";

const Ok = z.object({ ok: z.literal(true) });
const Queued = z.object({ message: MessageLogRow });

/**
 * Email from the firm's own mailbox (doc 37, T14): Settings → Email, a test
 * send, "Email" on a bill or a statement, and the send log. Sending queues a
 * job; the worker makes the PDF and sends it with retries.
 */
export async function mailRoutes(
  app: FastifyInstance,
  opts: {
    db: Db;
    key?: Buffer;
    transport: MailTransport;
    /** Development and tests may use a mail server on this machine. */
    allowInternal: boolean;
  },
) {
  const { db, key, transport, allowInternal } = opts;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const needKey = () => {
    if (!key) throw mailUnavailable();
    return key;
  };
  const view = async (firmId: string) =>
    mailboxView(await loadMailbox(db, firmId), !!key);

  typed.get(
    "/settings/email",
    { preHandler: app.inFirm(), schema: { response: { 200: MailboxView } } },
    async (req) => view(req.firm.id),
  );

  typed.put(
    "/settings/email",
    {
      preHandler: app.inFirm("settings"),
      schema: { body: MailboxInput, response: { 200: MailboxView } },
    },
    async (req) => {
      const secret = needKey();
      try {
        await checkSmtpTarget(req.body.host, req.body.port, { allowInternal });
      } catch (error) {
        if (error instanceof SmtpTargetError)
          throw invalidFields({ [error.field]: error.message }) as AppError;
        throw error;
      }
      const row = await saveMailbox(
        db,
        secret,
        req.firm.id,
        req.body,
        expectedVersion(req.headers["if-match"]),
      );
      return mailboxView(row, true);
    },
  );

  typed.delete(
    "/settings/email",
    { preHandler: app.inFirm("settings"), schema: { response: { 200: Ok } } },
    async (req) => {
      await removeMailbox(
        db,
        req.firm.id,
        expectedVersion(req.headers["if-match"]),
      );
      return { ok: true as const };
    },
  );

  typed.post(
    "/settings/email/test",
    {
      preHandler: app.inFirm("settings"),
      schema: { body: MailTestInput, response: { 200: Ok } },
    },
    async (req) => {
      const result = await sendTestMail(
        db,
        { key: needKey(), transport },
        req.firm.id,
        req.body.to ?? req.user.email,
        req.user.id,
      );
      if (!result.ok)
        throw new AppError(
          "MAIL_FAILED",
          MAIL_ERROR_TEXT[result.category],
          422,
          { category: result.category },
        );
      return { ok: true as const };
    },
  );

  typed.get(
    "/messages",
    {
      preHandler: app.inFirm(),
      schema: {
        querystring: MessageLogQuery,
        response: { 200: z.array(MessageLogRow) },
      },
    },
    async (req) =>
      listMessages(
        db,
        req.firm.id,
        req.query,
        // Without the reports right, only what they sent themselves.
        canReadBooks(req.firm.role) ? undefined : req.user.id,
      ),
  );

  /** One message for the queue: refused, before anything is saved, when no mailbox is set up. */
  const queue = async (
    req: FastifyRequest,
    message: Omit<
      Parameters<typeof queueMessage>[2],
      "firmId" | "dedupeKey" | "createdBy"
    >,
  ) => {
    needKey();
    if (!(await loadMailbox(db, req.firm.id))) throw NOT_SET_UP();
    const idem = req.headers["idempotency-key"];
    const { row } = await queueMessage(db, app.jobs, {
      ...message,
      firmId: req.firm.id,
      // A repeated request (same key) finds the first message, never a second send.
      dedupeKey: `send:${typeof idem === "string" && idem ? idem : randomUUID()}`,
      createdBy: req.user.id,
    });
    return { message: messageView(row, null) };
  };

  typed.post(
    "/vouchers/:id/email",
    {
      preHandler: [
        ...app.inFirm(),
        async (req: FastifyRequest) =>
          requireVoucherRead(
            db,
            req.firm.id,
            req.firm.role,
            IdParams.parse(req.params).id,
            req.user.id,
          ),
      ],
      schema: {
        params: IdParams,
        body: MailSendInput,
        response: { 202: Queued },
      },
    },
    async (req, reply) => {
      const [voucher] = await db
        .select({
          number: schema.vouchers.number,
          partyId: schema.vouchers.partyId,
        })
        .from(schema.vouchers)
        .where(
          and(
            eq(schema.vouchers.firmId, req.firm.id),
            eq(schema.vouchers.id, req.params.id),
          ),
        );
      if (!voucher)
        throw new AppError("NOT_FOUND", "This entry was not found.", 404);
      const printable = await printVoucher(db, req.firm.id, req.params.id);
      const [firm] = await db
        .select({ name: schema.organization.name })
        .from(schema.organization)
        .where(eq(schema.organization.id, req.firm.id));
      const result = await queue(req, {
        kind: "voucher",
        recipient: req.body.to.join(", "),
        subject:
          req.body.subject ||
          `${printable.title} ${voucher.number} from ${firm?.name ?? ""}`.trim(),
        message: req.body.message?.trim() || printable.shareText,
        voucherId: req.params.id,
        partyId: voucher.partyId,
      });
      return reply.code(202).send(result);
    },
  );

  typed.post(
    "/parties/:id/statement/email",
    {
      preHandler: app.inFirm("reports"),
      schema: {
        params: IdParams,
        body: StatementMailInput,
        response: { 202: Queued },
      },
    },
    async (req, reply) => {
      const { periodFrom, periodTo } = req.body;
      if (periodFrom > periodTo)
        throw invalidFields({
          periodTo: "End the period after it starts.",
        }) as AppError;
      // Checks the party and the period now, so the worker's PDF will work.
      const doc = await statementDocument(
        db,
        req.firm.id,
        req.params.id,
        periodFrom,
        periodTo,
      );
      const text = statementMail({
        firm: doc.firm,
        partyName: doc.party.name,
        from: periodFrom,
        to: periodTo,
      });
      const result = await queue(req, {
        kind: "statement",
        recipient: req.body.to.join(", "),
        subject: req.body.subject || text.subject,
        message: req.body.message?.trim() || text.text,
        partyId: req.params.id,
        periodFrom,
        periodTo,
      });
      return reply.code(202).send(result);
    },
  );
}
