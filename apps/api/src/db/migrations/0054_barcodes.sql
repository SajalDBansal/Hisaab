-- Barcodes (doc 37, T34): items.barcode, unique per firm among live items.
ALTER TABLE "items" ADD COLUMN "barcode" text;--> statement-breakpoint
CREATE UNIQUE INDEX "items_firm_barcode_idx" ON "items" USING btree ("firm_id","barcode") WHERE "items"."barcode" is not null and "items"."deleted_at" is null;