-- TDS and TCS sections master per firm and TCS on sales (doc 37, T28/T29).
CREATE TABLE "firm_tax_sections" (
	"firm_id" uuid PRIMARY KEY NOT NULL,
	"sections" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "tcs_section" text;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "tcs_rate" numeric(6, 3);--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "tcs_amount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "firm_tax_sections" ADD CONSTRAINT "firm_tax_sections_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;