CREATE TABLE "customer_email_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"email_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"content_id" text,
	"storage_key" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid,
	"answers_log_id" uuid,
	"answers_subject" text,
	"answers_sent_at" timestamp with time zone,
	"from_email" text NOT NULL,
	"from_name" text,
	"to_address" text,
	"subject" text DEFAULT '' NOT NULL,
	"reply" text,
	"text" text,
	"html" text,
	"status" text DEFAULT 'received' NOT NULL,
	"matched_by" text,
	"provider_id" text,
	"read_at" timestamp with time zone,
	"forwarded_at" timestamp with time zone,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "email_replies" jsonb;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "email_replies_token" text;--> statement-breakpoint
ALTER TABLE "customer_email_files" ADD CONSTRAINT "customer_email_files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_email_files" ADD CONSTRAINT "customer_email_files_email_id_customer_emails_id_fk" FOREIGN KEY ("email_id") REFERENCES "public"."customer_emails"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD CONSTRAINT "customer_emails_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD CONSTRAINT "customer_emails_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_email_files_email_idx" ON "customer_email_files" USING btree ("email_id");--> statement-breakpoint
CREATE INDEX "customer_emails_customer_idx" ON "customer_emails" USING btree ("customer_id","received_at");--> statement-breakpoint
CREATE INDEX "customer_emails_company_idx" ON "customer_emails" USING btree ("company_id","status","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_emails_provider_idx" ON "customer_emails" USING btree ("company_id","provider_id");--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_email_replies_token_unique" UNIQUE("email_replies_token");