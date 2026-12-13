import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./auth";
import { paise, primaryId, stamps } from "./columns";

// Bank statement import and matching (doc 37, T45).

/** A bank statement uploaded for one bank account. */
export const bankStatements = pgTable(
  "bank_statements",
  {
    id: primaryId(),
    firmId: uuid("firm_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    ledgerId: uuid("ledger_id").notNull(),
    fileName: text("file_name").notNull(),
    fileHash: text("file_hash").notNull(),
    fromDate: date("from_date", { mode: "string" }).notNull(),
    toDate: date("to_date", { mode: "string" }).notNull(),
    lineCount: integer("line_count").notNull(),
    addedCount: integer("added_count").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdByName: text("created_by_name").notNull(),
    ...stamps,
  },
  (t) => [
    uniqueIndex("bank_statements_file_key").on(
      t.firmId,
      t.ledgerId,
      t.fileHash,
    ),
    index("bank_statements_ledger_idx").on(t.firmId, t.ledgerId),
  ],
);

/**
 * One line of a statement. A line seen in an earlier, overlapping statement
 * (same fingerprint on the same account) is not stored twice.
 */
export const bankStatementLines = pgTable(
  "bank_statement_lines",
  {
    id: primaryId(),
    firmId: uuid("firm_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    statementId: uuid("statement_id")
      .notNull()
      .references(() => bankStatements.id, { onDelete: "cascade" }),
    ledgerId: uuid("ledger_id").notNull(),
    lineNo: integer("line_no").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    narration: text("narration").notNull().default(""),
    reference: text("reference").notNull().default(""),
    debit: paise("debit"),
    credit: paise("credit"),
    balance: bigint("balance", { mode: "number" }),
    fingerprint: text("fingerprint").notNull(),
    status: text("status").notNull().default("open"),
    voucherId: uuid("voucher_id"),
    ...stamps,
  },
  (t) => [
    uniqueIndex("bank_statement_lines_fingerprint").on(
      t.firmId,
      t.ledgerId,
      t.fingerprint,
    ),
    index("bank_statement_lines_statement_idx").on(t.statementId, t.lineNo),
    check(
      "bank_statement_lines_status_check",
      sql`${t.status} in ('open', 'matched', 'ignored')`,
    ),
    check(
      "bank_statement_lines_amount_check",
      sql`(${t.debit} > 0 and ${t.credit} = 0) or (${t.credit} > 0 and ${t.debit} = 0)`,
    ),
  ],
);
