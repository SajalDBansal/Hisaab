-- Godowns (doc 37, T32) and serial / IMEI numbers (T33): godowns table, line godown, stock transfers, godown minimums, track-serials flag and line serials.
CREATE TABLE "godowns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"name" text NOT NULL,
	"address" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "godown_levels" jsonb;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "track_serials" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "voucher_lines" ADD COLUMN "godown_id" uuid;--> statement-breakpoint
ALTER TABLE "voucher_lines" ADD COLUMN "serials" text[];--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "stock_transfer" jsonb;--> statement-breakpoint
ALTER TABLE "godowns" ADD CONSTRAINT "godowns_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "godowns_firm_name_idx" ON "godowns" USING btree ("firm_id",lower("name"));--> statement-breakpoint
ALTER TABLE "voucher_lines" ADD CONSTRAINT "voucher_lines_godown_id_godowns_id_fk" FOREIGN KEY ("godown_id") REFERENCES "public"."godowns"("id") ON DELETE restrict ON UPDATE no action;