-- Bulk entries and transaction import (doc 37, T44/T68): one batch per uploaded sheet or grid (keyed by the file's content hash) and the per-row result log.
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
ALTER TABLE "entry_import_batches" ADD CONSTRAINT "entry_import_batches_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_import_rows" ADD CONSTRAINT "entry_import_rows_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_import_rows" ADD CONSTRAINT "entry_import_rows_batch_id_entry_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."entry_import_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "entry_import_batches_key" ON "entry_import_batches" USING btree ("firm_id","batch_key");--> statement-breakpoint
CREATE INDEX "entry_import_batches_firm_idx" ON "entry_import_batches" USING btree ("firm_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_import_rows_key" ON "entry_import_rows" USING btree ("batch_id","row_key");--> statement-breakpoint
CREATE INDEX "entry_import_rows_firm_idx" ON "entry_import_rows" USING btree ("firm_id");