CREATE TABLE "property_package_price_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"property_package_id" uuid NOT NULL,
	"round_id" uuid,
	"round_name" text NOT NULL,
	"kind" text NOT NULL,
	"from_cents" integer,
	"to_cents" integer,
	"regular_from_cents" integer,
	"regular_to_cents" integer,
	"by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "property_package_rounds" ADD COLUMN "season_price_cents" integer;--> statement-breakpoint
ALTER TABLE "property_package_price_changes" ADD CONSTRAINT "property_package_price_changes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_package_price_changes" ADD CONSTRAINT "property_package_price_changes_property_package_id_property_packages_id_fk" FOREIGN KEY ("property_package_id") REFERENCES "public"."property_packages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_package_price_changes" ADD CONSTRAINT "property_package_price_changes_round_id_package_lines_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."package_lines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_package_price_changes" ADD CONSTRAINT "property_package_price_changes_by_id_employees_id_fk" FOREIGN KEY ("by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "property_package_price_changes_idx" ON "property_package_price_changes" USING btree ("property_package_id","created_at");