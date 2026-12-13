import { createHash } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import {
  canVoucher,
  prepareEntryImport,
  roleFlag,
  type EntryImportGroup,
  type EntryImportLookup,
} from "@repo/core";
import {
  EntryImportInput,
  type EntryImportBatch,
  type EntryImportKind,
  type EntryImportRow,
  type EntryImportSummary,
  type Voucher,
} from "@repo/contracts";
import { schema, type Db } from "@repo/backend/db/client";
import { AppError } from "@repo/backend/lib/app-error";
import { notFound } from "@repo/backend/modules/masters/shared";
import { loadReportBooks } from "@repo/backend/modules/reports/books";
import { parseEntry } from "../recurring/recurring.service";
import {
  requireRight,
  vouchersService,
  type Ctx,
} from "../vouchers/vouchers.service";

const { entryImportBatches: batches, entryImportRows: results } = schema;

/** Each row goes through the same create as the single-entry screens. */
const POSTERS: Record<
  EntryImportKind,
  (db: Db, ctx: Ctx, input: never) => Promise<Voucher>
> = {
  sale: vouchersService.sale,
  purchase: vouchersService.purchase,
  receipt: vouchersService.receipt,
  payment: vouchersService.payment,
  expense: vouchersService.expense,
  journal: vouchersService.journal,
};

/** The firm's masters the sheet's names are looked up in. */
export async function importLookup(
  db: Db,
  firmId: string,
): Promise<EntryImportLookup> {
  const books = await loadReportBooks(db, firmId);
  return {
    parties: books.parties.map((p) => ({
      id: p.id,
      name: p.name,
      type: p.type,
    })),
    ledgers: books.ledgers.map((l) => ({
      id: l.id,
      name: l.name,
      shortName: l.shortName,
      kind: l.kind,
    })),
    items: books.items.map((i) => ({
      id: i.id,
      name: i.name,
      code: i.code,
      gstRate: i.gstRate,
    })),
    accounts: (books.accounts ?? []).map((a) => ({ id: a.id, name: a.name })),
  };
}

/**
 * Same file, same batch: a file is known by its content (kind + cells), the
 * grid by the request's idempotency key.
 */
export function batchKey(input: EntryImportInput, requestKey: string) {
  if (input.source === "grid") return `grid:${requestKey}`;
  const hash = createHash("sha256")
    .update(JSON.stringify([input.kind, input.rows]), "utf8")
    .digest("hex");
  return `file:${hash}`;
}

function problemOf(error: unknown) {
  if (error instanceof AppError) {
    const [field, message] = Object.entries(error.fields ?? {})[0] ?? [];
    return {
      field: field ?? null,
      message:
        message && message !== error.message
          ? `${error.message} ${message}`
          : error.message,
    };
  }
  return { field: null, message: "This entry could not be saved." };
}

type Stored = typeof results.$inferSelect;
const rowView = (
  r: Stored,
  status: EntryImportRow["status"] = r.status as EntryImportRow["status"],
): EntryImportRow => ({
  key: r.rowKey,
  rows: r.rows,
  status,
  label: r.label,
  voucherId: r.voucherId,
  voucherNumber: r.voucherNumber,
  field: r.field,
  message: r.message,
});

function visible(ctx: Ctx, row: { kind: string; createdBy: string }) {
  return (
    canVoucher(ctx.role, row.kind as EntryImportKind, "create") &&
    (!roleFlag(ctx.role, "ownRecordsOnly") || row.createdBy === ctx.id)
  );
}

function summaryOf(
  b: typeof batches.$inferSelect,
  rows: Stored[],
): EntryImportSummary {
  return {
    id: b.id,
    kind: b.kind as EntryImportKind,
    source: b.source as "file" | "grid",
    fileName: b.fileName,
    rowCount: b.rowCount,
    createdCount: rows.filter((r) => r.status === "created").length,
    failedCount: rows.filter((r) => r.status === "failed").length,
    createdAt: b.createdAt.toISOString(),
    createdByName: b.createdByName,
  };
}

/** Make one entry, or record why not; never twice for the same batch and row. */
async function importGroup(
  db: Db,
  ctx: Ctx,
  batchId: string,
  fileName: string,
  group: EntryImportGroup,
): Promise<EntryImportRow> {
  return db.transaction(async (tx) => {
    // Two uploads of the same file at once wait here, so a row is made once.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`entry-import:${batchId}:${group.key}`}, 0))`,
    );
    const [before] = await tx
      .select()
      .from(results)
      .where(and(eq(results.batchId, batchId), eq(results.rowKey, group.key)))
      .for("update");
    if (before?.status === "created") return rowView(before, "skipped");
    let outcome: Pick<
      Stored,
      "status" | "voucherId" | "voucherNumber" | "field" | "message"
    >;
    if (group.problem) {
      outcome = {
        status: "failed",
        voucherId: null,
        voucherNumber: null,
        field: group.problem.field,
        message: `Row ${group.problem.row}: ${group.problem.message}`,
      };
    } else {
      try {
        const input = parseEntry(group.type, group.input ?? {});
        const voucher = await POSTERS[group.type](
          tx as unknown as Db,
          {
            ...ctx,
            idem: undefined,
            auditNote: `Imported from ${fileName}, row ${group.rows.join(", ")}`,
          },
          input as never,
        );
        outcome = {
          status: "created",
          voucherId: voucher.id,
          voucherNumber: voucher.number,
          field: null,
          message: null,
        };
      } catch (error) {
        // The entry's own savepoint rolled back; the log row is still written.
        outcome = {
          status: "failed",
          voucherId: null,
          voucherNumber: null,
          ...problemOf(error),
        };
      }
    }
    const values = {
      ...outcome,
      rows: group.rows,
      label: group.label.slice(0, 200),
      updatedAt: new Date(),
    };
    const [saved] = before
      ? await tx
          .update(results)
          .set({
            ...values,
            attempts: sql`${results.attempts} + 1`,
            version: sql`${results.version} + 1`,
          })
          .where(eq(results.id, before.id))
          .returning()
      : await tx
          .insert(results)
          .values({
            id: uuidv7(),
            firmId: ctx.firmId,
            batchId,
            rowKey: group.key,
            ...values,
          })
          .returning();
    if (!saved) throw new Error("The import log row was not saved.");
    return rowView(saved);
  });
}

export const entryImportsService = {
  async run(
    db: Db,
    ctx: Ctx,
    body: EntryImportInput,
    requestKey: string,
  ): Promise<EntryImportBatch> {
    const input = EntryImportInput.parse(body);
    requireRight(ctx.role, input.kind, "create");
    const plan = prepareEntryImport(
      input.kind,
      input.rows,
      await importLookup(db, ctx.firmId),
    );
    if (plan.problem) throw new AppError("IMPORT_SHEET", plan.problem, 422);
    const key = batchKey(input, requestKey);
    await db
      .insert(batches)
      .values({
        id: uuidv7(),
        firmId: ctx.firmId,
        batchKey: key,
        kind: input.kind,
        source: input.source,
        fileName: input.fileName,
        rowCount: input.rows.length - 1,
        createdBy: ctx.id,
        createdByName: ctx.name,
      })
      .onConflictDoNothing();
    const [batch] = await db
      .select()
      .from(batches)
      .where(and(eq(batches.firmId, ctx.firmId), eq(batches.batchKey, key)));
    if (!batch) throw notFound("import");
    // A grid key reused for another kind of entry is a mistake, not a replay.
    if (batch.kind !== input.kind)
      throw new AppError(
        "KEY_REUSED",
        "This request key belongs to another import. Try again.",
        409,
      );
    const rows: EntryImportRow[] = [];
    // One transaction per entry, in sheet order: a bad row never stops the rest.
    for (const group of plan.groups)
      rows.push(await importGroup(db, ctx, batch.id, input.fileName, group));
    const stored = await db
      .select()
      .from(results)
      .where(eq(results.batchId, batch.id));
    return {
      ...summaryOf(batch, stored),
      skippedCount: rows.filter((r) => r.status === "skipped").length,
      rows,
    };
  },

  async list(db: Db, ctx: Ctx): Promise<EntryImportSummary[]> {
    const list = await db
      .select()
      .from(batches)
      .where(eq(batches.firmId, ctx.firmId))
      .orderBy(desc(batches.createdAt))
      .limit(100);
    const shown = list.filter((b) => visible(ctx, b)).slice(0, 50);
    const stored = shown.length
      ? await db
          .select()
          .from(results)
          .where(
            inArray(
              results.batchId,
              shown.map((b) => b.id),
            ),
          )
      : [];
    return shown.map((b) =>
      summaryOf(
        b,
        stored.filter((r) => r.batchId === b.id),
      ),
    );
  },

  async get(db: Db, ctx: Ctx, id: string): Promise<EntryImportBatch> {
    const [batch] = await db
      .select()
      .from(batches)
      .where(and(eq(batches.firmId, ctx.firmId), eq(batches.id, id)));
    if (!batch || !visible(ctx, batch)) throw notFound("import");
    const stored = await db
      .select()
      .from(results)
      .where(eq(results.batchId, batch.id));
    const order = (r: Stored) => r.rows[0] ?? 0;
    stored.sort((a, b) => order(a) - order(b));
    return {
      ...summaryOf(batch, stored),
      skippedCount: 0,
      rows: stored.map((r) => rowView(r)),
    };
  },
};
