import * as demo from "@repo/core";
import * as c from "@repo/contracts";
import { z } from "zod";
import type { Client } from "./client";

/** Bulk entries and transaction import (doc 37, T44/T68). */
export interface EntryImportService {
  /** Post each row through its type's own create; the same file twice makes nothing twice. */
  run(
    input: c.EntryImportInput,
    requestKey: string,
  ): Promise<c.EntryImportBatch>;
  list(): Promise<c.EntryImportSummary[]>;
  get(id: string): Promise<c.EntryImportBatch>;
}

export function entryImportServices({ request }: Client): EntryImportService {
  return {
    run: (input, requestKey) =>
      request("/entry-imports", c.EntryImportBatch, {
        body: c.EntryImportInput.parse(input),
        headers: { "idempotency-key": requestKey },
      }),
    list: () => request("/entry-imports", z.array(c.EntryImportSummary)),
    get: (id) => request(`/entry-imports/${id}`, c.EntryImportBatch),
  };
}

// ---------------------------------------------------------------------------
// Demo: the same rules on the in-memory books
// ---------------------------------------------------------------------------

const POST: Record<c.EntryImportKind, (input: never) => Promise<demo.Voucher>> =
  {
    sale: demo.voucherService.createSale,
    purchase: demo.voucherService.createPurchase,
    receipt: demo.voucherService.createReceipt,
    payment: demo.voucherService.createPayment,
    expense: demo.voucherService.createExpense,
    journal: demo.voucherService.createJournal,
  };

interface DemoBatch {
  summary: Omit<c.EntryImportSummary, "createdCount" | "failedCount">;
  key: string;
  rows: Map<string, c.EntryImportRow>;
}
const batches: DemoBatch[] = [];

/** A cheap content key for the demo (the server uses SHA-256). */
function contentKey(input: c.EntryImportInput) {
  const text = JSON.stringify([input.kind, input.rows]);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ch, 0x5bd1e995) >>> 0;
  }
  return `file:${h1.toString(16)}${h2.toString(16)}:${text.length}`;
}

export async function demoLookup(): Promise<demo.EntryImportLookup> {
  const [parties, ledgers, items, accounts] = await Promise.all([
    demo.partyService.list(),
    demo.ledgerService.listCashAndBank(),
    demo.itemService.list(),
    demo.accountService.list(),
  ]);
  return {
    parties: parties.map(({ party }) => ({
      id: party.id,
      name: party.name,
      type: party.type,
    })),
    ledgers: ledgers.map(({ ledger }) => ({
      id: ledger.id,
      name: ledger.name,
      shortName: ledger.shortName,
      kind: ledger.kind,
    })),
    items: items.map(({ item }) => ({
      id: item.id,
      name: item.name,
      code: item.code,
      gstRate: item.gstRate,
    })),
    accounts: accounts.map((a) => ({ id: a.id, name: a.name })),
  };
}

function view(batch: DemoBatch, rows: c.EntryImportRow[], skipped: number) {
  const stored = [...batch.rows.values()];
  return {
    ...batch.summary,
    createdCount: stored.filter((r) => r.status === "created").length,
    failedCount: stored.filter((r) => r.status === "failed").length,
    skippedCount: skipped,
    rows,
  };
}

export const demoEntryImportService: EntryImportService = {
  async run(body, requestKey) {
    const input = c.EntryImportInput.parse(body);
    const plan = demo.prepareEntryImport(
      input.kind,
      input.rows,
      await demoLookup(),
    );
    if (plan.problem) throw new Error(plan.problem);
    const key =
      input.source === "grid" ? `grid:${requestKey}` : contentKey(input);
    let batch = batches.find((b) => b.key === key);
    if (!batch) {
      batch = {
        key,
        rows: new Map(),
        summary: {
          id: crypto.randomUUID(),
          kind: input.kind,
          source: input.source,
          fileName: input.fileName,
          rowCount: input.rows.length - 1,
          createdAt: new Date().toISOString(),
          createdByName: "You (demo)",
        },
      };
      batches.unshift(batch);
    }
    const out: c.EntryImportRow[] = [];
    for (const group of plan.groups) {
      const before = batch.rows.get(group.key);
      if (before?.status === "created") {
        out.push({ ...before, status: "skipped" });
        continue;
      }
      let row: c.EntryImportRow = {
        key: group.key,
        rows: group.rows,
        status: "failed",
        label: group.label,
        voucherId: null,
        voucherNumber: null,
        field: group.problem?.field ?? null,
        message: group.problem
          ? `Row ${group.problem.row}: ${group.problem.message}`
          : null,
      };
      if (!group.problem) {
        // The demo's ids aren't UUIDs, so its own create checks the input.
        try {
          const voucher = await POST[group.type](group.input as never);
          row = {
            ...row,
            status: "created",
            voucherId: voucher.id,
            voucherNumber: voucher.number,
          };
        } catch (error) {
          row.message =
            error instanceof Error
              ? error.message
              : "This entry could not be saved.";
        }
      }
      batch.rows.set(group.key, row);
      out.push(row);
    }
    return view(batch, out, out.filter((r) => r.status === "skipped").length);
  },
  async list() {
    return batches.map((b) => {
      const { rows: _rows, skippedCount: _s, ...summary } = view(b, [], 0);
      return summary;
    });
  },
  async get(id) {
    const batch = batches.find((b) => b.summary.id === id);
    if (!batch) throw new Error("This import was not found.");
    return view(batch, [...batch.rows.values()], 0);
  },
};
