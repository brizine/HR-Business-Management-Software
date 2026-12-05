CREATE TABLE "website_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text DEFAULT 'estimate' NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"email" text,
	"street" text NOT NULL,
	"city" text,
	"zip" text,
	"services" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"yard" text,
	"message" text,
	"text_consent" boolean DEFAULT false NOT NULL,
	"text_consent_at" timestamp with time zone,
	"text_consent_wording" text,
	"page" text,
	"referrer" text,
	"campaign" text,
	"status" text DEFAULT 'new' NOT NULL,
	"spam_reason" text,
	"answered_at" timestamp with time zone,
	"answered_by_id" uuid,
	"customer_id" uuid,
	"property_id" uuid,
	"matched_existing" boolean DEFAULT false NOT NULL,
	"email_match_customer_id" uuid,
	"note_id" uuid,
	"details_at" timestamp with time zone,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "website_settings" jsonb;--> statement-breakpoint
ALTER TABLE "website_requests" ADD CONSTRAINT "website_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_requests" ADD CONSTRAINT "website_requests_answered_by_id_employees_id_fk" FOREIGN KEY ("answered_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_requests" ADD CONSTRAINT "website_requests_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_requests" ADD CONSTRAINT "website_requests_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_requests" ADD CONSTRAINT "website_requests_email_match_customer_id_customers_id_fk" FOREIGN KEY ("email_match_customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_requests" ADD CONSTRAINT "website_requests_note_id_customer_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."customer_notes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "website_requests_company_idx" ON "website_requests" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "website_requests_phone_idx" ON "website_requests" USING btree ("company_id","phone");