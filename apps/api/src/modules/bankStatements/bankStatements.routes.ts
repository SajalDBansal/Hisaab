import {
  BankStatementSummary,
  BankStatementView,
  IdParams,
  StatementConfirmInput,
  StatementConfirmResult,
  StatementLineAction,
  StatementListQuery,
  StatementUploadInput,
  StatementUploadResult,
} from "@repo/contracts";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Db } from "@repo/backend/db/client";
import { expectedVersion } from "@repo/backend/modules/masters/shared";
import type { Ctx } from "../vouchers/vouchers.service";
import { bankStatementsService } from "./bankStatements.service";

const ctxOf = (req: FastifyRequest): Ctx => ({
  id: req.user.id,
  name: req.user.name,
  firmId: req.firm.id,
  role: req.firm.role,
});

const LineParams = z.object({ id: z.uuid(), lineId: z.uuid() });

/**
 * Bank statements (doc 37, T45): the same right as bank reconciliation
 * (cash and bank). Ticking an entry off goes through the voucher's own bank
 * date, so the usual edit rights and the audit log apply.
 */
export async function bankStatementRoutes(
  app: FastifyInstance,
  options: { db: Db },
) {
  const { db } = options;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const access = app.inFirm("payments");
  typed.get(
    "/bank-statements",
    {
      preHandler: access,
      schema: {
        querystring: StatementListQuery,
        response: { 200: z.array(BankStatementSummary) },
      },
    },
    (req) => bankStatementsService.list(db, ctxOf(req), req.query.ledgerId),
  );
  typed.post(
    "/bank-statements",
    {
      preHandler: access,
      bodyLimit: 2_000_000,
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
      schema: {
        body: StatementUploadInput,
        response: { 200: StatementUploadResult },
      },
    },
    (req) => bankStatementsService.upload(db, ctxOf(req), req.body),
  );
  typed.get(
    "/bank-statements/:id",
    {
      preHandler: access,
      schema: { params: IdParams, response: { 200: BankStatementView } },
    },
    (req) => bankStatementsService.view(db, ctxOf(req), req.params.id),
  );
  typed.post(
    "/bank-statements/:id/lines/:lineId",
    {
      preHandler: access,
      schema: {
        params: LineParams,
        body: StatementLineAction,
        response: { 200: BankStatementView },
      },
    },
    (req) =>
      bankStatementsService.act(
        db,
        ctxOf(req),
        req.params.id,
        req.params.lineId,
        expectedVersion(req.headers["if-match"]),
        req.body,
      ),
  );
  typed.post(
    "/bank-statements/:id/confirm",
    {
      preHandler: access,
      schema: {
        params: IdParams,
        body: StatementConfirmInput,
        response: { 200: StatementConfirmResult },
      },
    },
    (req) =>
      bankStatementsService.confirm(db, ctxOf(req), req.params.id, req.body),
  );
  typed.delete(
    "/bank-statements/:id",
    {
      preHandler: access,
      schema: {
        params: IdParams,
        response: { 200: z.object({ ok: z.literal(true) }) },
      },
    },
    async (req) => {
      await bankStatementsService.remove(db, ctxOf(req), req.params.id);
      return { ok: true as const };
    },
  );
}
