CREATE TABLE "crew_day_starts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"crew_id" uuid NOT NULL,
	"date" date NOT NULL,
	"start_time" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crews" ADD COLUMN "start_time" text DEFAULT '08:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "planned_arrive_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "planned_stop" integer;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "planned_minutes" integer;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "planned_drive_seconds" integer;--> statement-breakpoint
ALTER TABLE "crew_day_starts" ADD CONSTRAINT "crew_day_starts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crew_day_starts" ADD CONSTRAINT "crew_day_starts_crew_id_crews_id_fk" FOREIGN KEY ("crew_id") REFERENCES "public"."crews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crew_day_starts_crew_date_idx" ON "crew_day_starts" USING btree ("crew_id","date");--> statement-breakpoint
CREATE INDEX "crew_day_starts_company_date_idx" ON "crew_day_starts" USING btree ("company_id","date");