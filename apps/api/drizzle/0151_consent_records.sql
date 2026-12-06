CREATE TABLE "customer_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"property_id" uuid,
	"kind" text NOT NULL,
	"granted" boolean NOT NULL,
	"source" text NOT NULL,
	"by_employee_id" uuid,
	"ip" text,
	"user_agent" text,
	"wording" text,
	"method" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "text_offers_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "response_ip" text;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "response_user_agent" text;--> statement-breakpoint
ALTER TABLE "text_batches" ADD COLUMN "offer" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_consents" ADD CONSTRAINT "customer_consents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_consents" ADD CONSTRAINT "customer_consents_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_consents" ADD CONSTRAINT "customer_consents_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_consents" ADD CONSTRAINT "customer_consents_by_employee_id_employees_id_fk" FOREIGN KEY ("by_employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_consents_customer_idx" ON "customer_consents" USING btree ("customer_id","kind","created_at");--> statement-breakpoint
-- A property's own bill to email that is really a former bill-to's address: the bill-to changed and the old address
-- stayed, so the new owner's invoices went to the old owner. Cleared, so they go to the current bill-to.
UPDATE "properties" p SET "billing_email" = NULL
WHERE p."billing_email" IS NOT NULL
  AND EXISTS (SELECT 1 FROM "property_assignments" a JOIN "customers" c ON c."id" = a."customer_id"
              WHERE a."property_id" = p."id" AND a."role" = 'bill_to' AND a."end_date" IS NOT NULL
                AND lower(btrim(p."billing_email")) IN (lower(btrim(coalesce(c."email", ''))), lower(btrim(coalesce(c."billing_email", '')))))
  AND NOT EXISTS (SELECT 1 FROM "property_assignments" a JOIN "customers" c ON c."id" = a."customer_id"
              WHERE a."property_id" = p."id" AND a."role" = 'bill_to' AND a."end_date" IS NULL
                AND lower(btrim(p."billing_email")) IN (lower(btrim(coalesce(c."email", ''))), lower(btrim(coalesce(c."billing_email", '')))));
