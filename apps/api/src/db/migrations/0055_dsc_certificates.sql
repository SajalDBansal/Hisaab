-- Digital signature certificates (doc 37, T17): public details plus the PFX and password sealed with AES-256-GCM under DSC_SECRET_KEY.
CREATE TABLE "dsc_certificates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"issuer" text NOT NULL,
	"serial" text NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_to" timestamp with time zone NOT NULL,
	"fingerprint" text NOT NULL,
	"sealed" text NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dsc_certificates" ADD CONSTRAINT "dsc_certificates_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dsc_certificates_firm_idx" ON "dsc_certificates" USING btree ("firm_id");