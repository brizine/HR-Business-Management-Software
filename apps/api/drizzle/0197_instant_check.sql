ALTER TABLE "estimate_lines" ADD COLUMN "online_priced" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "shaded_sq_ft" double precision;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "verified_sq_ft" double precision;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "check_measurement_id" uuid;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_check_measurement_id_measurements_id_fk" FOREIGN KEY ("check_measurement_id") REFERENCES "public"."measurements"("id") ON DELETE set null ON UPDATE no action;