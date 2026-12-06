-- Bulk entries and transaction import (doc 37, T44/T68) and bank statement import (T45): entry_import_batches/rows, bank_statements and their lines.
CREATE TABLE "entry_import_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"batch_key" text NOT NULL,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"file_name" text NOT NULL,
	"row_count" integer NOT NULL,
	"created_by" uuid NOT NULL,
	"created_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "entry_import_batches_kind_check" CHECK ("entry_import_batches"."kind" in ('sale', 'purchase', 'receipt', 'payment', 'expense', 'journal')),
	CONSTRAINT "entry_import_batches_source_check" CHECK ("entry_import_batches"."source" in ('file', 'grid'))
);
--> statement-breakpoint
CREATE TABLE "entry_import_rows" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"row_key" text NOT NULL,
	"rows" jsonb NOT NULL,
	"status" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"voucher_id" uuid,
	"voucher_number" text,
	"field" text,
	"message" text,
	"attempts" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "entry_import_rows_status_check" CHECK ("entry_import_rows"."status" in ('created', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "bank_statement_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"statement_id" uuid NOT NULL,
	"ledger_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"date" date NOT NULL,
	"narration" text DEFAULT '' NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"debit" bigint DEFAULT 0 NOT NULL,
	"credit" bigint DEFAULT 0 NOT NULL,
	"balance" bigint,
	"fingerprint" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"voucher_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "bank_statement_lines_status_check" CHECK ("bank_statement_lines"."status" in ('open', 'matched', 'ignored')),
	CONSTRAINT "bank_statement_lines_amount_check" CHECK (("bank_statement_lines"."debit" > 0 and "bank_statement_lines"."credit" = 0) or ("bank_statement_lines"."credit" > 0 and "bank_statement_lines"."debit" = 0))
);
--> statement-breakpoint
CREATE TABLE "bank_statements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"ledger_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"file_hash" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"line_count" integer NOT NULL,
	"added_count" integer NOT NULL,
	"created_by" uuid NOT NULL,
	"created_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entry_import_batches" ADD CONSTRAINT "entry_import_batches_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_import_rows" ADD CONSTRAINT "entry_import_rows_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_import_rows" ADD CONSTRAINT "entry_import_rows_batch_id_entry_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."entry_import_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_statement_id_bank_statements_id_fk" FOREIGN KEY ("statement_id") REFERENCES "public"."bank_statements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "entry_import_batches_key" ON "entry_import_batches" USING btree ("firm_id","batch_key");--> statement-breakpoint
CREATE INDEX "entry_import_batches_firm_idx" ON "entry_import_batches" USING btree ("firm_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_import_rows_key" ON "entry_import_rows" USING btree ("batch_id","row_key");--> statement-breakpoint
CREATE INDEX "entry_import_rows_firm_idx" ON "entry_import_rows" USING btree ("firm_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_statement_lines_fingerprint" ON "bank_statement_lines" USING btree ("firm_id","ledger_id","fingerprint");--> statement-breakpoint
CREATE INDEX "bank_statement_lines_statement_idx" ON "bank_statement_lines" USING btree ("statement_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_statements_file_key" ON "bank_statements" USING btree ("firm_id","ledger_id","file_hash");--> statement-breakpoint
CREATE INDEX "bank_statements_ledger_idx" ON "bank_statements" USING btree ("firm_id","ledger_id");