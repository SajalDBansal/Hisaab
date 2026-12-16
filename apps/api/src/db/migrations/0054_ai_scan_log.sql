-- AI bill scanning (doc 37, T69): ai_scan_log, one row per model call per firm (daily limit, token usage, reuse of the answer for the same file); the bill image is not stored.
CREATE TABLE "ai_scan_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"content_hash" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"output" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_scan_log" ADD CONSTRAINT "ai_scan_log_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_scan_log_firm_day_idx" ON "ai_scan_log" USING btree ("firm_id","day");--> statement-breakpoint
CREATE INDEX "ai_scan_log_firm_hash_idx" ON "ai_scan_log" USING btree ("firm_id","content_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_scan_log_pending_key" ON "ai_scan_log" USING btree ("firm_id","content_hash") WHERE status = 'pending';