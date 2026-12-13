import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { IdempotencyHeaders, Voucher } from "@repo/contracts";
import {
  JobWorkMoveInput,
  JobWorkOrderInput,
  JobWorkOrderRow,
  JobWorkStockRow,
} from "@repo/contracts/src/inventory";
import { createJobWork, jobWorkOrders, jobWorkStock, today } from "@repo/core";
import type { Db } from "@repo/backend/db/client";
import { AppError } from "@repo/backend/lib/app-error";
import { withFirmWrite } from "@repo/backend/lib/firm-write";
import { requireFeature } from "@repo/backend/modules/features/features.repo";
import { loadReportBooks } from "@repo/backend/modules/reports/books";
import {
  idemOf,
  rememberAnswer,
  replayOf,
} from "@repo/backend/modules/vouchers/idempotency";
import { saveChanges } from "@repo/backend/modules/vouchers/persist";
import { loadBooks } from "@repo/backend/modules/vouchers/snapshot";
import { assertStockRole, rule } from "./manufacturing.routes";

const readOnly = {
  isolationLevel: "repeatable read",
  accessMode: "read only",
} as const;

/**
 * Job work (doc 37, T41): orders, material sent and received, stock with job
 * workers and the outstanding orders report. Inventory only: nothing is
 * posted. Every route needs the module switched on.
 */
export async function jobWorkRoutes(app: FastifyInstance, { db }: { db: Db }) {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/inventory/job-work/orders",
    {
      preHandler: app.inFirm(),
      schema: { response: { 200: z.array(JobWorkOrderRow) } },
    },
    async (req) =>
      db.transaction(async (tx) => {
        await requireFeature(tx, req.firm.id, "jobWork");
        const books = await loadReportBooks(tx, req.firm.id);
        return jobWorkOrders(
          books.vouchers,
          books.items,
          books.parties,
          today(),
        );
      }, readOnly),
  );

  // Values of stock with job workers are blanked for roles without cost visibility.
  typed.get(
    "/inventory/job-work/stock",
    {
      preHandler: app.inFirm(),
      schema: { response: { 200: z.array(JobWorkStockRow) } },
    },
    async (req) =>
      db.transaction(async (tx) => {
        await requireFeature(tx, req.firm.id, "jobWork");
        const books = await loadReportBooks(tx, req.firm.id);
        return jobWorkStock(books.items, books.vouchers, books.parties);
      }, readOnly),
  );

  const record = (
    path: string,
    body: typeof JobWorkOrderInput | typeof JobWorkMoveInput,
    order: boolean,
  ) =>
    typed.post(
      path,
      {
        preHandler: app.inFirm(["purchase", "accounts"]),
        schema: {
          headers: IdempotencyHeaders,
          body,
          response: { 201: Voucher },
        },
      },
      async (req, reply) => {
        const input = req.body as JobWorkOrderInput & JobWorkMoveInput;
        const actor = { ...req.user, firmId: req.firm.id };
        const idem = idemOf(String(req.headers["idempotency-key"]), {
          firmId: req.firm.id,
          route: `${req.method} ${req.url}`,
          body: req.body,
        });
        const result = await withFirmWrite(db, req.firm.id, async (tx) => {
          await assertStockRole(
            tx,
            req.firm.id,
            req.user.id,
            "record job work",
          );
          const replay =
            idem && (await replayOf<Voucher>(tx, req.user.id, idem));
          if (replay) return replay;
          await requireFeature(tx, req.firm.id, "jobWork");
          const items = [
            ...(input.lines ?? []),
            ...(input.output ?? []),
            ...(input.made ? [input.made, ...input.made.components] : []),
          ].map((l) => l.itemId);
          const snap = await loadBooks(tx, req.firm.id, actor, {
            items,
            parties: [input.partyId],
          });
          if (items.some((id) => snap.deleted.has(id)))
            throw new AppError("ITEM_DELETED", "Choose an active item.", 400);
          const voucher = rule(
            () =>
              createJobWork(
                snap.books,
                order
                  ? { ...input, kind: "order" }
                  : {
                      ...input,
                      godownId:
                        input.godownId === "main" ? undefined : input.godownId,
                    },
              ),
            "INVALID_JOB_WORK",
          );
          const saved = await saveChanges(tx, req.firm.id, actor, snap);
          const answer = Voucher.parse({
            ...voucher,
            id: saved.idOf(voucher.id),
            version: saved.versions.get(voucher.id) ?? 1,
          });
          if (idem) await rememberAnswer(tx, req.user.id, idem, 201, answer);
          return answer;
        });
        return reply.code(201).send(result);
      },
    );

  record("/inventory/job-work/orders", JobWorkOrderInput, true);
  record("/inventory/job-work/moves", JobWorkMoveInput, false);
}

type JobWorkOrderInput = z.infer<typeof JobWorkOrderInput>;
type JobWorkMoveInput = z.infer<typeof JobWorkMoveInput>;
