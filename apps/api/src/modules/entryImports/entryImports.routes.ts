import {
  EntryImportBatch,
  EntryImportInput,
  EntryImportSummary,
  IdParams,
} from "@repo/contracts";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Db } from "@repo/backend/db/client";
import type { Ctx } from "../vouchers/vouchers.service";
import { entryImportsService } from "./entryImports.service";

const ctxOf = (req: FastifyRequest): Ctx => ({
  id: req.user.id,
  name: req.user.name,
  firmId: req.firm.id,
  role: req.firm.role,
});

const Headers = z.object({ "idempotency-key": z.uuid() });

/**
 * Bulk entries and transaction import (doc 37, T44/T68). Online only: each
 * row is posted by the same create as its single-entry screen, so it needs
 * that type's create right, open books and (for money entries) no approval.
 */
export async function entryImportRoutes(
  app: FastifyInstance,
  options: { db: Db },
) {
  const { db } = options;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.post(
    "/entry-imports",
    {
      preHandler: app.inFirm(),
      bodyLimit: 2_000_000,
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
      schema: {
        body: EntryImportInput,
        headers: Headers,
        response: { 200: EntryImportBatch },
      },
    },
    (req) =>
      entryImportsService.run(
        db,
        ctxOf(req),
        req.body,
        req.headers["idempotency-key"],
      ),
  );
  typed.get(
    "/entry-imports",
    {
      preHandler: app.inFirm(),
      schema: { response: { 200: z.array(EntryImportSummary) } },
    },
    (req) => entryImportsService.list(db, ctxOf(req)),
  );
  typed.get(
    "/entry-imports/:id",
    {
      preHandler: app.inFirm(),
      schema: { params: IdParams, response: { 200: EntryImportBatch } },
    },
    (req) => entryImportsService.get(db, ctxOf(req), req.params.id),
  );
}
