ALTER TABLE "visits" ADD COLUMN "on_the_way_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "on_the_way_by_id" uuid;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_on_the_way_by_id_employees_id_fk" FOREIGN KEY ("on_the_way_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;