ALTER TABLE "pay_periods" ADD COLUMN "removed_by_id" uuid;--> statement-breakpoint
ALTER TABLE "pay_periods" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pay_periods" ADD CONSTRAINT "pay_periods_removed_by_id_employees_id_fk" FOREIGN KEY ("removed_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;