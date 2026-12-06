import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./auth";
import { primaryId, stamps } from "./columns";

// Bulk entries / transaction import (doc 37, T44/T68).

/**
 * One uploaded sheet or grid. `batch_key` is the file's content hash (or the
 * grid's idempotency key): the same file again finds this batch, so rows it
 * already made are never made twice.
 */
export const entryImportBatches = pgTable(
  "entry_import_batches",
  {
    id: primaryId(),
    firmId: uuid("firm_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    batchKey: text("batch_key").notNull(),
    kind: text("kind").notNull(),
    source: text("source").notNull(),
    fileName: text("file_name").notNull(),
    rowCount: integer("row_count").notNull(),
    // No foreign key: the log outlives the user
    createdBy: uuid("created_by").notNull(),
    createdByName: text("created_by_name").notNull(),
    ...stamps,
  },
  (t) => [
    uniqueIndex("entry_import_batches_key").on(t.firmId, t.batchKey),
    index("entry_import_batches_firm_idx").on(t.firmId, t.createdAt),
    check(
      "entry_import_batches_kind_check",
      sql`${t.kind} in ('sale', 'purchase', 'receipt', 'payment', 'expense', 'journal')`,
    ),
    check(
      "entry_import_batches_source_check",
      sql`${t.source} in ('file', 'grid')`,
    ),
  ],
);

/** The result of each entry of a batch: the voucher it made, or why not. */
export const entryImportRows = pgTable(
  "entry_import_rows",
  {
    id: primaryId(),
    firmId: uuid("firm_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => entryImportBatches.id, { onDelete: "cascade" }),
    // "row:5", or "ref:a1" for a bill or journal made of several rows
    rowKey: text("row_key").notNull(),
    rows: jsonb("rows").$type<number[]>().notNull(),
    status: text("status").notNull(),
    label: text("label").notNull().default(""),
    voucherId: uuid("voucher_id"),
    voucherNumber: text("voucher_number"),
    field: text("field"),
    message: text("message"),
    attempts: integer("attempts").notNull().default(1),
    ...stamps,
  },
  (t) => [
    uniqueIndex("entry_import_rows_key").on(t.batchId, t.rowKey),
    index("entry_import_rows_firm_idx").on(t.firmId),
    check(
      "entry_import_rows_status_check",
      sql`${t.status} in ('created', 'failed')`,
    ),
  ],
);
