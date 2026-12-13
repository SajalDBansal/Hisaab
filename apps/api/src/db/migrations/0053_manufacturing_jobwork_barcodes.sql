-- Manufacturing (doc 37, T40), job work (T41) and barcodes (T34): boms table and vouchers.production, vouchers.job_work, items.barcode (unique per firm among live items).
CREATE TABLE "boms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"output_qty" numeric(14, 3) NOT NULL,
	"components" jsonb NOT NULL,
	"note" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "barcode" text;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "production" jsonb;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "job_work" jsonb;--> statement-breakpoint
ALTER TABLE "boms" ADD CONSTRAINT "boms_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boms" ADD CONSTRAINT "boms_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "boms_firm_item_idx" ON "boms" USING btree ("firm_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "items_firm_barcode_idx" ON "items" USING btree ("firm_id","barcode") WHERE "items"."barcode" is not null and "items"."deleted_at" is null;