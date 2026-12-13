import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import {
  MATCH_WINDOW_DAYS,
  bankCandidates,
  statementFingerprints,
  suggestMatches,
  today,
  type MatchCandidate,
} from "@repo/core";
import {
  StatementUploadInput,
  type BankStatementLine,
  type BankStatementSummary,
  type BankStatementView,
  type StatementConfirmInput,
  type StatementLineAction,
  type StatementUploadResult,
} from "@repo/contracts";
import { schema, type Db } from "@repo/backend/db/client";
import { AppError } from "@repo/backend/lib/app-error";
import {
  editedElsewhere,
  notFound,
} from "@repo/backend/modules/masters/shared";
import { loadReportBooks } from "@repo/backend/modules/reports/books";
import { vouchersService, type Ctx } from "../vouchers/vouchers.service";

const { bankStatements: statements, bankStatementLines: lines } = schema;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type LineRow = typeof lines.$inferSelect;

async function bankLedger(db: Pick<Db, "select">, firmId: string, id: string) {
  const [ledger] = await db
    .select({ id: schema.ledgers.id, kind: schema.ledgers.kind })
    .from(schema.ledgers)
    .where(
      and(
        eq(schema.ledgers.firmId, firmId),
        eq(schema.ledgers.id, id),
        isNull(schema.ledgers.deletedAt),
      ),
    );
  if (!ledger || ledger.kind !== "bank") throw notFound("bank account");
  return ledger;
}

async function summaries(
  db: Pick<Db, "select">,
  firmId: string,
  rows: (typeof statements.$inferSelect)[],
): Promise<BankStatementSummary[]> {
  if (!rows.length) return [];
  const counts = await db
    .select({
      statementId: lines.statementId,
      status: lines.status,
      n: sql<number>`count(*)::int`,
    })
    .from(lines)
    .where(
      and(
        eq(lines.firmId, firmId),
        inArray(
          lines.statementId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .groupBy(lines.statementId, lines.status);
  const count = (id: string, status: string) =>
    counts.find((c) => c.statementId === id && c.status === status)?.n ?? 0;
  return rows.map((s) => ({
    id: s.id,
    ledgerId: s.ledgerId,
    fileName: s.fileName,
    fromDate: s.fromDate,
    toDate: s.toDate,
    lineCount: s.lineCount,
    addedCount: s.addedCount,
    matchedCount: count(s.id, "matched"),
    openCount: count(s.id, "open"),
    createdAt: s.createdAt.toISOString(),
    createdByName: s.createdByName,
  }));
}

async function statementRow(db: Pick<Db, "select">, ctx: Ctx, id: string) {
  const [row] = await db
    .select()
    .from(statements)
    .where(and(eq(statements.firmId, ctx.firmId), eq(statements.id, id)));
  if (!row) throw notFound("statement");
  return row;
}

/** The account's entries, as match candidates. */
async function candidatesFor(db: Db, firmId: string, ledgerId: string) {
  const books = await loadReportBooks(db, firmId);
  const ledger = books.ledgers.find((l) => l.id === ledgerId);
  if (!ledger) throw notFound("bank account");
  return bankCandidates(ledger, books.vouchers, books.parties);
}

/** Tick the entry off on the line's date (never before the entry's own date). */
async function clearEntry(
  tx: Tx,
  ctx: Ctx,
  line: LineRow,
  candidate: MatchCandidate,
) {
  const date = candidate.date > line.date ? candidate.date : line.date;
  if (date > today())
    throw new AppError(
      "BANK_DATE_FUTURE",
      "This line is dated in the future; it can be matched on that date.",
      409,
    );
  await vouchersService.bankDate(
    tx as unknown as Db,
    ctx,
    candidate.voucherId,
    date,
    line.ledgerId,
  );
}

async function lockedLine(
  tx: Tx,
  ctx: Ctx,
  statementId: string,
  lineId: string,
  version: number,
) {
  const [line] = await tx
    .select()
    .from(lines)
    .where(
      and(
        eq(lines.firmId, ctx.firmId),
        eq(lines.statementId, statementId),
        eq(lines.id, lineId),
      ),
    )
    .for("update");
  if (!line) throw notFound("statement line");
  if (line.version !== version) throw editedElsewhere("statement line");
  return line;
}

async function matchLine(
  tx: Tx,
  ctx: Ctx,
  line: LineRow,
  voucherId: string,
  candidates: MatchCandidate[],
) {
  if (line.status !== "open")
    throw new AppError(
      "LINE_STATE",
      line.status === "matched"
        ? "This line is already matched. Unmatch it first."
        : "This line is ignored. Bring it back first.",
      409,
    );
  const candidate = candidates.find((c) => c.voucherId === voucherId);
  if (!candidate) throw notFound("entry on this bank account");
  if (candidate.amount !== line.credit - line.debit)
    throw new AppError(
      "AMOUNT_MISMATCH",
      "The entry's amount isn't the line's amount (money in and out must match too).",
      409,
    );
  const [taken] = await tx
    .select({ id: lines.id })
    .from(lines)
    .where(
      and(
        eq(lines.firmId, ctx.firmId),
        eq(lines.ledgerId, line.ledgerId),
        eq(lines.voucherId, voucherId),
        eq(lines.status, "matched"),
      ),
    );
  if (taken || candidate.clearedOn)
    throw new AppError(
      "ALREADY_MATCHED",
      "This entry is already ticked off against the bank statement.",
      409,
    );
  await clearEntry(tx, ctx, line, candidate);
  await tx
    .update(lines)
    .set({
      status: "matched",
      voucherId,
      version: sql`${lines.version} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(lines.id, line.id));
}

export const bankStatementsService = {
  /** Store a statement's lines; lines already seen on this account are skipped. */
  async upload(
    db: Db,
    ctx: Ctx,
    body: StatementUploadInput,
  ): Promise<StatementUploadResult> {
    const input = StatementUploadInput.parse(body);
    await bankLedger(db, ctx.firmId, input.ledgerId);
    const hash = createHash("sha256")
      .update(JSON.stringify(input.lines), "utf8")
      .digest("hex");
    const result = await db.transaction(async (tx) => {
      // One upload per account at a time, so fingerprints are checked in order.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`bank-statement:${input.ledgerId}`}, 0))`,
      );
      const [existing] = await tx
        .select()
        .from(statements)
        .where(
          and(
            eq(statements.firmId, ctx.firmId),
            eq(statements.ledgerId, input.ledgerId),
            eq(statements.fileHash, hash),
          ),
        );
      if (existing) return { row: existing, already: true, duplicates: 0 };
      const dates = input.lines.map((l) => l.date).sort();
      const id = uuidv7();
      const prints = statementFingerprints(input.lines);
      await tx.insert(statements).values({
        id,
        firmId: ctx.firmId,
        ledgerId: input.ledgerId,
        fileName: input.fileName,
        fileHash: hash,
        fromDate: dates[0] ?? today(),
        toDate: dates[dates.length - 1] ?? today(),
        lineCount: input.lines.length,
        addedCount: 0,
        createdBy: ctx.id,
        createdByName: ctx.name,
      });
      const added = await tx
        .insert(lines)
        .values(
          input.lines.map((l, i) => ({
            id: uuidv7(),
            firmId: ctx.firmId,
            statementId: id,
            ledgerId: input.ledgerId,
            lineNo: l.lineNo,
            date: l.date,
            narration: l.narration,
            reference: l.reference,
            debit: l.debit,
            credit: l.credit,
            balance: l.balance,
            fingerprint: prints[i] ?? `${i}`,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: lines.id });
      const [row] = await tx
        .update(statements)
        .set({ addedCount: added.length })
        .where(eq(statements.id, id))
        .returning();
      if (!row) throw notFound("statement");
      return {
        row,
        already: false,
        duplicates: input.lines.length - added.length,
      };
    });
    const [statement] = await summaries(db, ctx.firmId, [result.row]);
    if (!statement) throw notFound("statement");
    return {
      statement,
      duplicates: result.duplicates,
      alreadyUploaded: result.already,
    };
  },

  async list(
    db: Db,
    ctx: Ctx,
    ledgerId?: string,
  ): Promise<BankStatementSummary[]> {
    const rows = await db
      .select()
      .from(statements)
      .where(
        and(
          eq(statements.firmId, ctx.firmId),
          ledgerId ? eq(statements.ledgerId, ledgerId) : undefined,
        ),
      )
      .orderBy(desc(statements.createdAt))
      .limit(100);
    return summaries(db, ctx.firmId, rows);
  },

  /** The statement's lines with their matches and suggestions. */
  async view(db: Db, ctx: Ctx, id: string): Promise<BankStatementView> {
    const row = await statementRow(db, ctx, id);
    const [stored, candidates] = await Promise.all([
      db
        .select()
        .from(lines)
        .where(and(eq(lines.firmId, ctx.firmId), eq(lines.statementId, id)))
        .orderBy(asc(lines.date), asc(lines.lineNo)),
      candidatesFor(db, ctx.firmId, row.ledgerId),
    ]);
    const suggestions = suggestMatches(
      stored.map((l) => ({
        id: l.id,
        date: l.date,
        debit: l.debit,
        credit: l.credit,
        reference: l.reference,
        narration: l.narration,
        status: l.status as "open" | "matched" | "ignored",
        voucherId: l.voucherId,
      })),
      candidates,
    );
    const byId = new Map(candidates.map((c) => [c.voucherId, c]));
    const [statement] = await summaries(db, ctx.firmId, [row]);
    if (!statement) throw notFound("statement");
    return {
      statement,
      lines: stored.map((l): BankStatementLine => {
        const suggested =
          l.status === "open" ? suggestions.get(l.id) : undefined;
        const match =
          (l.voucherId ? byId.get(l.voucherId) : undefined) ??
          (suggested ? byId.get(suggested) : undefined) ??
          null;
        return {
          id: l.id,
          lineNo: l.lineNo,
          date: l.date,
          narration: l.narration,
          reference: l.reference,
          debit: l.debit,
          credit: l.credit,
          balance: l.balance,
          status: l.status as BankStatementLine["status"],
          voucherId: l.voucherId,
          match,
          suggested: !!suggested,
          version: l.version,
        };
      }),
      open: candidates.filter((c) => !c.clearedOn),
      windowDays: MATCH_WINDOW_DAYS,
    };
  },

  /** Match, unmatch, ignore or bring back one line (If-Match: its version). */
  async act(
    db: Db,
    ctx: Ctx,
    statementId: string,
    lineId: string,
    version: number,
    action: StatementLineAction,
  ) {
    const row = await statementRow(db, ctx, statementId);
    const candidates = await candidatesFor(db, ctx.firmId, row.ledgerId);
    await db.transaction(async (tx) => {
      const line = await lockedLine(tx, ctx, statementId, lineId, version);
      if (action.action === "match")
        return matchLine(tx, ctx, line, action.voucherId, candidates);
      if (action.action === "unmatch") {
        if (line.status !== "matched" || !line.voucherId)
          throw new AppError("LINE_STATE", "This line isn't matched.", 409);
        // Untick the entry unless it was ticked off some other way since.
        const entry = candidates.find((c) => c.voucherId === line.voucherId);
        if (entry?.clearedOn)
          await vouchersService.bankDate(
            tx as unknown as Db,
            ctx,
            line.voucherId,
            null,
            line.ledgerId,
          );
      } else if (action.action === "ignore") {
        if (line.status !== "open")
          throw new AppError(
            "LINE_STATE",
            "Only an open line can be ignored.",
            409,
          );
      } else if (line.status !== "ignored")
        throw new AppError("LINE_STATE", "This line isn't ignored.", 409);
      await tx
        .update(lines)
        .set({
          status: action.action === "ignore" ? "ignored" : "open",
          voucherId: null,
          version: sql`${lines.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(lines.id, line.id));
    });
    return this.view(db, ctx, statementId);
  },

  /** Confirm many suggestions; each line on its own, so one stale line doesn't stop the rest. */
  async confirm(
    db: Db,
    ctx: Ctx,
    statementId: string,
    input: StatementConfirmInput,
  ) {
    const row = await statementRow(db, ctx, statementId);
    const candidates = await candidatesFor(db, ctx.firmId, row.ledgerId);
    let confirmed = 0;
    const problems: string[] = [];
    for (const item of input.lines) {
      try {
        await db.transaction(async (tx) => {
          const line = await lockedLine(
            tx,
            ctx,
            statementId,
            item.id,
            item.version,
          );
          await matchLine(tx, ctx, line, item.voucherId, candidates);
        });
        // A later line may not take the same entry.
        const c = candidates.find((x) => x.voucherId === item.voucherId);
        if (c) c.clearedOn = today();
        confirmed++;
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        problems.push(error.message);
      }
    }
    return {
      confirmed,
      problems,
      view: await this.view(db, ctx, statementId),
    };
  },

  async remove(db: Db, ctx: Ctx, id: string) {
    const row = await statementRow(db, ctx, id);
    const [matched] = await db
      .select({ id: lines.id })
      .from(lines)
      .where(and(eq(lines.statementId, row.id), eq(lines.status, "matched")))
      .limit(1);
    if (matched)
      throw new AppError(
        "STATEMENT_MATCHED",
        "Unmatch this statement's lines before removing it.",
        409,
      );
    await db.delete(statements).where(eq(statements.id, row.id));
  },
};
