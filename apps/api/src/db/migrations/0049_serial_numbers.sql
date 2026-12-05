-- Serial / IMEI numbers (doc 37, T33): items that track them and the serials on voucher lines.
ALTER TABLE "items" ADD COLUMN "track_serials" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "voucher_lines" ADD COLUMN "serials" text[];