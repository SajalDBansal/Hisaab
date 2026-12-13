import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { v7 as uuidv7 } from "uuid";
import { IdempotencyHeaders, IdParams, Voucher } from "@repo/contracts";
import {
  Godown,
  GodownInput,
  GodownStockQuery,
  GodownStockRow,
  StockTransferInput,
  StockTransferRow,
  SerialQuery,
  SerialRow,
} from "@repo/contracts/src/inventory";
import {
  can,
  cleanGodown,
  createStockTransfer,
  godownStock,
  serialReport,
  stockTransferRows,
  type Role,
} from "@repo/core";
import { schema, type Db } from "@repo/backend/db/client";
import { AppError } from "@repo/backend/lib/app-error";
import { withFirmWrite } from "@repo/backend/lib/firm-write";
import { requireFeature } from "@repo/backend/modules/features/features.repo";
import { loadGodowns } from "@repo/backend/modules/godowns/godowns.repo";
import { expectedVersion } from "@repo/backend/modules/masters/shared";
import { loadReportBooks } from "@repo/backend/modules/reports/books";
import {
  idemOf,
  rememberAnswer,
  replayOf,
} from "@repo/backend/modules/vouchers/idempotency";
import { saveChanges } from "@repo/backend/modules/vouchers/persist";
import { loadBooks } from "@repo/backend/modules/vouchers/snapshot";

const readOnly = {
  isolationLevel: "repeatable read",
  accessMode: "read only",
} as const;

/** A godown just written, read back inside the same transaction. */
async function savedGodown(
  tx: Parameters<typeof loadGodowns>[0],
  firmId: string,
  id: string,
) {
  const row = (await loadGodowns(tx, firmId)).find((g) => g.id === id);
  if (!row) throw new AppError("NOT_FOUND", "This godown was not found.", 404);
  return row;
}

/** The core explains problems in plain words; a switched-off module is FEATURE_OFF. */
function rule<T>(work: () => T, code: string): T {
  try {
    return work();
  } catch (err) {
    if (err instanceof AppError || !(err instanceof Error)) throw err;
    if (err.name === "FeatureOffError")
      throw new AppError("FEATURE_OFF", err.message, 409);
    throw new AppError(code, err.message, 409);
  }
}

/**
 * Godowns (doc 37, T32): the godown master, stock per godown and transfers.
 * Every member reads godowns (the bill forms pick from them); the settings
 * right changes them; purchase or accounts rights move stock between them.
 * Writes are refused while the godowns module is switched off.
 */
export async function godownRoutes(app: FastifyInstance, { db }: { db: Db }) {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/inventory/godowns",
    {
      preHandler: app.inFirm(),
      schema: { response: { 200: z.array(Godown) } },
    },
    async (req) => loadGodowns(db, req.firm.id),
  );

  const save = async (
    firmId: string,
    input: GodownInput,
    id?: string,
    version?: number,
  ) =>
    withFirmWrite(db, firmId, async (tx) => {
      await requireFeature(tx, firmId, "godowns");
      const rows = await loadGodowns(tx, firmId);
      const clean = rule(() => cleanGodown(input, rows, id), "INVALID_GODOWN");
      const values = {
        name: clean.name,
        address: clean.address ?? null,
        active: clean.active,
      };
      if (!id) {
        const newId = uuidv7();
        await tx
          .insert(schema.godowns)
          .values({ id: newId, firmId, ...values });
        return savedGodown(tx, firmId, newId);
      }
      const current = rows.find((g) => g.id === id);
      if (!current)
        throw new AppError("NOT_FOUND", "This godown was not found.", 404);
      if (current.version !== version)
        throw new AppError(
          "EDITED_ELSEWHERE",
          "Someone else changed this godown. Reload and try again.",
          409,
        );
      await tx
        .update(schema.godowns)
        .set({
          ...values,
          version: sql`${schema.godowns.version} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(eq(schema.godowns.firmId, firmId), eq(schema.godowns.id, id)),
        );
      return savedGodown(tx, firmId, id);
    });

  typed.post(
    "/inventory/godowns",
    {
      preHandler: app.inFirm("settings"),
      schema: { body: GodownInput, response: { 201: Godown } },
    },
    async (req, reply) =>
      reply.code(201).send(await save(req.firm.id, req.body)),
  );

  typed.put(
    "/inventory/godowns/:id",
    {
      preHandler: app.inFirm("settings"),
      schema: {
        params: IdParams,
        body: GodownInput,
        response: { 200: Godown },
      },
    },
    async (req) =>
      save(
        req.firm.id,
        req.body,
        req.params.id,
        expectedVersion(req.headers["if-match"]),
      ),
  );

  // Stock per godown at FIFO cost; values are blanked for roles without cost visibility.
  typed.get(
    "/inventory/godown-stock",
    {
      preHandler: app.inFirm(),
      schema: {
        querystring: GodownStockQuery,
        response: { 200: z.array(GodownStockRow) },
      },
    },
    async (req) =>
      db.transaction(async (tx) => {
        const books = await loadReportBooks(tx, req.firm.id);
        const godowns = await loadGodowns(tx, req.firm.id);
        return godownStock(
          books.items,
          books.vouchers,
          godowns,
          req.query.date,
        );
      }, readOnly),
  );

  // Serial-wise report (doc 37, T33): where each serial is, with its history.
  typed.get(
    "/inventory/serials",
    {
      preHandler: app.inFirm(),
      schema: {
        querystring: SerialQuery,
        response: { 200: z.array(SerialRow) },
      },
    },
    async (req) =>
      db.transaction(async (tx) => {
        await requireFeature(tx, req.firm.id, "serials");
        const books = await loadReportBooks(tx, req.firm.id);
        const godowns = await loadGodowns(tx, req.firm.id);
        return serialReport(
          books.items,
          books.vouchers,
          godowns,
          req.query.search,
        );
      }, readOnly),
  );

  typed.get(
    "/inventory/transfers",
    {
      preHandler: app.inFirm(),
      schema: { response: { 200: z.array(StockTransferRow) } },
    },
    async (req) =>
      db.transaction(async (tx) => {
        const books = await loadReportBooks(tx, req.firm.id);
        const godowns = await loadGodowns(tx, req.firm.id);
        return stockTransferRows(books.vouchers, books.items, godowns);
      }, readOnly),
  );

  typed.post(
    "/inventory/transfers",
    {
      preHandler: app.inFirm(["purchase", "accounts"]),
      schema: {
        headers: IdempotencyHeaders,
        body: StockTransferInput,
        response: { 201: Voucher },
      },
    },
    async (req, reply) => {
      const actor = { ...req.user, firmId: req.firm.id };
      const idem = idemOf(String(req.headers["idempotency-key"]), {
        firmId: req.firm.id,
        route: `${req.method} ${req.url}`,
        body: req.body,
      });
      const result = await withFirmWrite(db, req.firm.id, async (tx) => {
        const [member] = await tx
          .select()
          .from(schema.member)
          .where(
            and(
              eq(schema.member.organizationId, req.firm.id),
              eq(schema.member.userId, req.user.id),
            ),
          );
        const role = member?.role as Role | undefined;
        if (!role || !(can(role, "purchase") || can(role, "accounts")))
          throw new AppError(
            "FORBIDDEN",
            "Your role can't move stock between godowns.",
            403,
          );
        const replay = idem && (await replayOf<Voucher>(tx, req.user.id, idem));
        if (replay) return replay;
        await requireFeature(tx, req.firm.id, "godowns");
        const snap = await loadBooks(tx, req.firm.id, actor, {
          items: req.body.lines.map((l) => l.itemId),
        });
        if (req.body.lines.some((l) => snap.deleted.has(l.itemId)))
          throw new AppError("ITEM_DELETED", "Choose an active item.", 400);
        const main = (id?: string) => (id === "main" ? undefined : id);
        const voucher = rule(
          () =>
            createStockTransfer(snap.books, {
              ...req.body,
              fromGodownId: main(req.body.fromGodownId),
              toGodownId: main(req.body.toGodownId),
            }),
          "INVALID_STOCK_TRANSFER",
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
}
