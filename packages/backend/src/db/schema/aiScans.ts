import { sql } from "drizzle-orm";
import {
  date,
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

/**
 * AI bill scans (doc 37, T69): one row per call to the model, for the daily
 * limit, cost visibility and reusing the answer for the same file. The bill
 * itself is never stored here; only what the model read from it.
 */
export const aiScanLog = pgTable(
  "ai_scan_log",
  {
    id: primaryId(),
    firmId: uuid("firm_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    userId: uuid("user_id").notNull(),
    // India date of the call, for the per-day limit.
    day: date("day", { mode: "string" }).notNull(),
    // SHA-256 of the file's bytes: the same file is answered from here.
    contentHash: text("content_hash").notNull(),
    model: text("model").notNull(),
    status: text("status").$type<"pending" | "ok" | "failed">().notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    // The checked model answer (RawBillScan) when status is ok.
    output: jsonb("output"),
    error: text("error"),
    ...stamps,
  },
  (t) => [
    index("ai_scan_log_firm_day_idx").on(t.firmId, t.day),
    index("ai_scan_log_firm_hash_idx").on(t.firmId, t.contentHash),
    // Two taps on the same file can't both call the model.
    uniqueIndex("ai_scan_log_pending_key")
      .on(t.firmId, t.contentHash)
      .where(sql`status = 'pending'`),
  ],
);
