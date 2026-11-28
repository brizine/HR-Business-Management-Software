CREATE TABLE "level_billing_agreements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"customer_id" uuid NOT NULL,
	"property_id" uuid,
	"reference" text,
	"name" text NOT NULL,
	"services" jsonb NOT NULL,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"first_bill_date" date NOT NULL,
	"billing_day" integer NOT NULL,
	"invoice_count" integer NOT NULL,
	"billed_count" integer DEFAULT 0 NOT NULL,
	"next_bill_date" date NOT NULL,
	"auto_create" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"paused_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"settlement" jsonb,
	"renewed_from_id" uuid,
	"notes" text,
	"created_by_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "level_agreement_id" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "level_index" integer;--> statement-breakpoint
ALTER TABLE "property_packages" ADD COLUMN "level_agreement_id" uuid;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "level_agreement_id" uuid;--> statement-breakpoint
ALTER TABLE "level_billing_agreements" ADD CONSTRAINT "level_billing_agreements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "level_billing_agreements" ADD CONSTRAINT "level_billing_agreements_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "level_billing_agreements" ADD CONSTRAINT "level_billing_agreements_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "level_billing_agreements" ADD CONSTRAINT "level_billing_agreements_renewed_from_id_level_billing_agreements_id_fk" FOREIGN KEY ("renewed_from_id") REFERENCES "public"."level_billing_agreements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "level_billing_agreements" ADD CONSTRAINT "level_billing_agreements_created_by_id_employees_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "level_agreements_company_number_idx" ON "level_billing_agreements" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "level_agreements_customer_idx" ON "level_billing_agreements" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "level_agreements_due_idx" ON "level_billing_agreements" USING btree ("status","next_bill_date");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_level_agreement_id_level_billing_agreements_id_fk" FOREIGN KEY ("level_agreement_id") REFERENCES "public"."level_billing_agreements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_packages" ADD CONSTRAINT "property_packages_level_agreement_id_level_billing_agreements_id_fk" FOREIGN KEY ("level_agreement_id") REFERENCES "public"."level_billing_agreements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_level_agreement_id_level_billing_agreements_id_fk" FOREIGN KEY ("level_agreement_id") REFERENCES "public"."level_billing_agreements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoices_level_idx" ON "invoices" USING btree ("level_agreement_id");