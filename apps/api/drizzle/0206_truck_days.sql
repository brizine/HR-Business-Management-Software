CREATE TABLE "truck_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"crew_id" uuid NOT NULL,
	"date" date NOT NULL,
	"vehicle_set" boolean DEFAULT false NOT NULL,
	"asset_id" uuid,
	"people_set" boolean DEFAULT false NOT NULL,
	"employee_ids" uuid[] DEFAULT ARRAY[]::uuid[] NOT NULL,
	"note" text,
	"updated_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "truck_days" ADD CONSTRAINT "truck_days_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck_days" ADD CONSTRAINT "truck_days_crew_id_crews_id_fk" FOREIGN KEY ("crew_id") REFERENCES "public"."crews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck_days" ADD CONSTRAINT "truck_days_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck_days" ADD CONSTRAINT "truck_days_updated_by_id_employees_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "truck_days_crew_date_idx" ON "truck_days" USING btree ("crew_id","date");--> statement-breakpoint
CREATE INDEX "truck_days_company_date_idx" ON "truck_days" USING btree ("company_id","date");