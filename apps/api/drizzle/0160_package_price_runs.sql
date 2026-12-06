CREATE TABLE "package_price_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"changes" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"detail" text,
	"claimed_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "package_price_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"package_id" uuid,
	"package_name" text NOT NULL,
	"kind" text NOT NULL,
	"change_by" text NOT NULL,
	"value" double precision NOT NULL,
	"round_to" integer DEFAULT 1 NOT NULL,
	"round_names" text[],
	"properties" integer DEFAULT 0 NOT NULL,
	"rounds" integer DEFAULT 0 NOT NULL,
	"work_orders" integer DEFAULT 0 NOT NULL,
	"notice" jsonb,
	"by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "property_package_price_changes" ADD COLUMN "run_id" uuid;--> statement-breakpoint
ALTER TABLE "package_price_notices" ADD CONSTRAINT "package_price_notices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_price_notices" ADD CONSTRAINT "package_price_notices_run_id_package_price_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."package_price_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_price_notices" ADD CONSTRAINT "package_price_notices_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_price_runs" ADD CONSTRAINT "package_price_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_price_runs" ADD CONSTRAINT "package_price_runs_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."packages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_price_runs" ADD CONSTRAINT "package_price_runs_by_id_employees_id_fk" FOREIGN KEY ("by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "package_price_notices_run_idx" ON "package_price_notices" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "package_price_notices_status_idx" ON "package_price_notices" USING btree ("status");--> statement-breakpoint
CREATE INDEX "package_price_runs_idx" ON "package_price_runs" USING btree ("company_id","package_id","created_at");--> statement-breakpoint
ALTER TABLE "property_package_price_changes" ADD CONSTRAINT "property_package_price_changes_run_id_package_price_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."package_price_runs"("id") ON DELETE set null ON UPDATE no action;