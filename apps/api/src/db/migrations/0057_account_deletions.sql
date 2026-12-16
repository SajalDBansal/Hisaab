-- Account deletion waiting list, and indexes on the links checked when a firm is erased.
CREATE TABLE "account_deletions" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delete_after" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_deletions" ADD CONSTRAINT "account_deletions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_deletions_due_idx" ON "account_deletions" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "allocations_bill_link_idx" ON "allocations" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "stock_movements_item_link_idx" ON "stock_movements" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "voucher_lines_item_link_idx" ON "voucher_lines" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "vouchers_against_idx" ON "vouchers" USING btree ("against_id") WHERE "vouchers"."against_id" is not null;--> statement-breakpoint
CREATE INDEX "vouchers_source_idx" ON "vouchers" USING btree ("source_id") WHERE "vouchers"."source_id" is not null;--> statement-breakpoint
CREATE INDEX "vouchers_converted_to_idx" ON "vouchers" USING btree ("converted_to_id") WHERE "vouchers"."converted_to_id" is not null;--> statement-breakpoint
CREATE INDEX "audit_log_voucher_link_idx" ON "audit_log" USING btree ("voucher_id");--> statement-breakpoint
CREATE INDEX "documents_voucher_link_idx" ON "documents" USING btree ("voucher_id") WHERE "documents"."voucher_id" is not null;