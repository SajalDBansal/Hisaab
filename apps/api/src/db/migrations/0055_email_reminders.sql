-- Email from the firm's own SMTP mailbox and the send / reminder log (doc 37, T14, T64); party email and reminder opt-out.
CREATE TYPE "public"."message_channel" AS ENUM('email', 'whatsapp');--> statement-breakpoint
CREATE TYPE "public"."message_kind" AS ENUM('voucher', 'statement', 'reminder', 'test');--> statement-breakpoint
CREATE TYPE "public"."message_status" AS ENUM('queued', 'retrying', 'sent', 'failed');--> statement-breakpoint
CREATE TYPE "public"."smtp_security" AS ENUM('starttls', 'ssl');--> statement-breakpoint
CREATE TABLE "firm_mailboxes" (
	"firm_id" uuid PRIMARY KEY NOT NULL,
	"host" text NOT NULL,
	"port" integer NOT NULL,
	"security" "smtp_security" NOT NULL,
	"username" text NOT NULL,
	"password_secret" text NOT NULL,
	"from_name" text NOT NULL,
	"from_address" text NOT NULL,
	"reply_to" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "message_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"kind" "message_kind" NOT NULL,
	"channel" "message_channel" DEFAULT 'email' NOT NULL,
	"dedupe_key" text NOT NULL,
	"recipient" text NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"voucher_id" uuid,
	"party_id" uuid,
	"period_from" text,
	"period_to" text,
	"message" text,
	"status" "message_status" DEFAULT 'queued' NOT NULL,
	"error_category" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reminder_settings" ADD COLUMN "email_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reminder_settings" ADD COLUMN "attach_statement" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "auto_reminders" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "firm_mailboxes" ADD CONSTRAINT "firm_mailboxes_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_log" ADD CONSTRAINT "message_log_firm_id_organization_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "message_log_dedupe_idx" ON "message_log" USING btree ("firm_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "message_log_firm_idx" ON "message_log" USING btree ("firm_id","created_at");