CREATE TABLE "visit_series" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid,
	"rule" jsonb NOT NULL,
	"off_months" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"start_date" date NOT NULL,
	"shift_days" integer DEFAULT 0 NOT NULL,
	"generated_through" date NOT NULL,
	"template" jsonb NOT NULL,
	"label" text NOT NULL,
	"paused_at" timestamp with time zone,
	"paused_from" date,
	"stopped_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "visit_series" ADD CONSTRAINT "visit_series_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_series" ADD CONSTRAINT "visit_series_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "visit_series_company_idx" ON "visit_series" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "visit_series_customer_idx" ON "visit_series" USING btree ("customer_id");