-- Optional modules (doc 37, Phase 3): one row per firm with the switched-on modules as a JSON object (missing = off).
CREATE TABLE "firm_features" (
	"firm_id" uuid PRIMARY KEY NOT NULL,
	"features" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "firm_features" ADD CONSTRAINT "firm_features_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;