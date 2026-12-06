ALTER TABLE "property_packages" ADD COLUMN "cancelled_from" text;--> statement-breakpoint
ALTER TABLE "visit_series" ADD COLUMN "cancellation_id" uuid;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "cancelled_from_date" date;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "cancellation_id" uuid;--> statement-breakpoint
ALTER TABLE "visit_series" ADD CONSTRAINT "visit_series_cancellation_id_cancellations_id_fk" FOREIGN KEY ("cancellation_id") REFERENCES "public"."cancellations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_cancellation_id_cancellations_id_fk" FOREIGN KEY ("cancellation_id") REFERENCES "public"."cancellations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "visits_cancelled_idx" ON "visits" USING btree ("customer_id") WHERE "visits"."status" = 'cancelled';