import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { v7 as uuidv7 } from "uuid";
import { IdempotencyHeaders, IdParams, Voucher } from "@repo/contracts";
import {
  Bom,
  BomCostSheet,
  BomInput,
  ProductionInput,
  ProductionRow,
} from "@repo/contracts/src/inventory";
import {
  bomCostSheet,
  can,
  cleanBom,
  createProduction,
  productionRows,
  type Role,
} from "@repo/core";
import { schema, type Db } from "@repo/backend/db/client";
import { AppError } from "@repo/backend/lib/app-error";
import { withFirmWrite } from "@repo/backend/lib/firm-write";
import { requireFeature } from "@repo/backend/modules/features/features.repo";
import {
  loadBoms,
  loadGodowns,
} from "@repo/backend/modules/godowns/godowns.repo";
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

/** The core explains problems in plain words; a switched-off module is FEATURE_OFF. */
export function rule<T>(work: () => T, code: string): T {
  try {
    return work();
  } catch (err) {
    if (err instanceof AppError || !(err instanceof Error)) throw err;
    if (err.name === "FeatureOffError")
      throw new AppError("FEATURE_OFF", err.message, 409);
    throw new AppError(code, err.message, 409);
  }
}

/** Purchase or accounts rights move stock (production, job work), checked again inside the write. */
export async function assertStockRole(
  tx: Pick<Db, "select">,
  firmId: string,
  userId: string,
  what: string,
) {
  const [member] = await tx
    .select()
    .from(schema.member)
    .where(
      and(
        eq(schema.member.organizationId, firmId),
        eq(schema.member.userId, userId),
      ),
    );
  const role = member?.role as Role | undefined;
  if (!role || !(can(role, "purchase") || can(role, "accounts")))
    throw new AppError("FORBIDDEN", `Your role can't ${what}.`, 403);
}

/**
 * Manufacturing (doc 37, T40): bills of materials, their cost sheets, the
 * production register and production entries. Every route needs the module
 * switched on; costs are blanked for roles that can't see them.
 */
export async function manufacturingRoutes(
  app: FastifyInstance,
  { db }: { db: Db },
) {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/inventory/boms",
    {
      preHandler: app.inFirm(),
      schema: { response: { 200: z.array(Bom) } },
    },
    async (req) =>
      db.transaction(async (tx) => {
        await requireFeature(tx, req.firm.id, "manufacturing");
        return loadBoms(tx, req.firm.id);
      }, readOnly),
  );

  const saveBom = async (
    firmId: string,
    input: BomInput,
    id?: string,
    version?: number,
  ) =>
    withFirmWrite(db, firmId, async (tx) => {
      await requireFeature(tx, firmId, "manufacturing");
      const rows = await loadBoms(tx, firmId);
      const books = await loadReportBooks(tx, firmId);
      const clean = rule(
        () => cleanBom(books.items, input, rows, id),
        "INVALID_BOM",
      );
      const values = {
        itemId: clean.itemId,
        outputQty: clean.outputQty,
        components: clean.components,
        note: clean.note ?? null,
        active: clean.active,
      };
      const savedId = id ?? uuidv7();
      if (!id)
        await tx.insert(schema.boms).values({ id: savedId, firmId, ...values });
      else {
        const current = rows.find((b) => b.id === id);
        if (!current)
          throw new AppError(
            "NOT_FOUND",
            "This bill of materials was not found.",
            404,
          );
        if (current.version !== version)
          throw new AppError(
            "EDITED_ELSEWHERE",
            "Someone else changed this bill of materials. Reload and try again.",
            409,
          );
        await tx
          .update(schema.boms)
          .set({
            ...values,
            version: sql`${schema.boms.version} + 1`,
            updatedAt: new Date(),
          })
          .where(and(eq(schema.boms.firmId, firmId), eq(schema.boms.id, id)));
      }
      const saved = (await loadBoms(tx, firmId)).find((b) => b.id === savedId);
      if (!saved)
        throw new AppError(
          "NOT_FOUND",
          "This bill of materials was not found.",
          404,
        );
      return saved;
    });

  typed.post(
    "/inventory/boms",
    {
      preHandler: app.inFirm(["purchase", "accounts"]),
      schema: { body: BomInput, response: { 201: Bom } },
    },
    async (req, reply) =>
      reply.code(201).send(await saveBom(req.firm.id, req.body)),
  );

  typed.put(
    "/inventory/boms/:id",
    {
      preHandler: app.inFirm(["purchase", "accounts"]),
      schema: { params: IdParams, body: BomInput, response: { 200: Bom } },
    },
    async (req) =>
      saveBom(
        req.firm.id,
        req.body,
        req.params.id,
        expectedVersion(req.headers["if-match"]),
      ),
  );

  // What a BOM costs today, at the FIFO cost of the stock in hand.
  typed.get(
    "/inventory/boms/:id/cost",
    {
      preHandler: app.inFirm(),
      schema: { params: IdParams, response: { 200: BomCostSheet } },
    },
    async (req) =>
      db.transaction(async (tx) => {
        await requireFeature(tx, req.firm.id, "manufacturing");
        const bom = (await loadBoms(tx, req.firm.id)).find(
          (b) => b.id === req.params.id,
        );
        if (!bom)
          throw new AppError(
            "NOT_FOUND",
            "This bill of materials was not found.",
            404,
          );
        const books = await loadReportBooks(tx, req.firm.id);
        return bomCostSheet(books.items, books.vouchers, bom);
      }, readOnly),
  );

  typed.get(
    "/inventory/productions",
    {
      preHandler: app.inFirm(),
      schema: { response: { 200: z.array(ProductionRow) } },
    },
    async (req) =>
      db.transaction(async (tx) => {
        await requireFeature(tx, req.firm.id, "manufacturing");
        const books = await loadReportBooks(tx, req.firm.id);
        const godowns = await loadGodowns(tx, req.firm.id);
        return productionRows(
          books.vouchers,
          books.items,
          godowns,
          books.parties,
        );
      }, readOnly),
  );

  typed.post(
    "/inventory/productions",
    {
      preHandler: app.inFirm(["purchase", "accounts"]),
      schema: {
        headers: IdempotencyHeaders,
        body: ProductionInput,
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
        await assertStockRole(
          tx,
          req.firm.id,
          req.user.id,
          "record production",
        );
        const replay = idem && (await replayOf<Voucher>(tx, req.user.id, idem));
        if (replay) return replay;
        await requireFeature(tx, req.firm.id, "manufacturing");
        // Without components the item's BOM gives them; load those items too.
        const bom = (await loadBoms(tx, req.firm.id)).find((b) =>
          req.body.bomId
            ? b.id === req.body.bomId
            : b.itemId === req.body.itemId && b.active,
        );
        const wanted = [
          req.body.itemId,
          ...(req.body.components ?? bom?.components ?? []).map(
            (c) => c.itemId,
          ),
        ];
        const snap = await loadBooks(tx, req.firm.id, actor, {
          items: wanted,
        });
        if (wanted.some((id) => snap.deleted.has(id)))
          throw new AppError("ITEM_DELETED", "Choose an active item.", 400);
        const voucher = rule(
          () =>
            createProduction(snap.books, {
              ...req.body,
              godownId:
                req.body.godownId === "main" ? undefined : req.body.godownId,
            }),
          "INVALID_PRODUCTION",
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
