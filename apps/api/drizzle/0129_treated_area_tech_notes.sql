CREATE TABLE "tech_note_views" (
	"note_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tech_note_views_note_id_visit_id_employee_id_pk" PRIMARY KEY("note_id","visit_id","employee_id")
);
--> statement-breakpoint
CREATE TABLE "tech_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"property_id" uuid,
	"scope" text NOT NULL,
	"visit_id" uuid,
	"property_package_id" uuid,
	"service_type_ids" uuid[] DEFAULT ARRAY[]::uuid[] NOT NULL,
	"body" text NOT NULL,
	"start_date" date,
	"end_date" date,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "application_records" ADD COLUMN "treated_area" text;--> statement-breakpoint
ALTER TABLE "estimate_lines" ADD COLUMN "treated_area" text DEFAULT 'lawn' NOT NULL;--> statement-breakpoint
ALTER TABLE "property_package_rounds" ADD COLUMN "treated_area" text;--> statement-breakpoint
ALTER TABLE "service_types" ADD COLUMN "treated_area" text DEFAULT 'lawn' NOT NULL;--> statement-breakpoint
ALTER TABLE "visit_lines" ADD COLUMN "treated_area" text DEFAULT 'lawn' NOT NULL;--> statement-breakpoint
ALTER TABLE "visit_products" ADD COLUMN "treated_area" text;--> statement-breakpoint
ALTER TABLE "tech_note_views" ADD CONSTRAINT "tech_note_views_note_id_tech_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."tech_notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tech_note_views" ADD CONSTRAINT "tech_note_views_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tech_note_views" ADD CONSTRAINT "tech_note_views_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tech_notes" ADD CONSTRAINT "tech_notes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tech_notes" ADD CONSTRAINT "tech_notes_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tech_notes" ADD CONSTRAINT "tech_notes_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tech_notes" ADD CONSTRAINT "tech_notes_property_package_id_property_packages_id_fk" FOREIGN KEY ("property_package_id") REFERENCES "public"."property_packages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tech_notes" ADD CONSTRAINT "tech_notes_created_by_id_employees_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tech_notes" ADD CONSTRAINT "tech_notes_updated_by_id_employees_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tech_note_views_visit_idx" ON "tech_note_views" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "tech_notes_visit_idx" ON "tech_notes" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "tech_notes_package_idx" ON "tech_notes" USING btree ("property_package_id");--> statement-breakpoint
CREATE INDEX "tech_notes_company_idx" ON "tech_notes" USING btree ("company_id");