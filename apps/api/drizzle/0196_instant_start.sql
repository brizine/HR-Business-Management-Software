ALTER TABLE "estimates" ADD COLUMN "customer_measured" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "verified_by_id" uuid;--> statement-breakpoint
ALTER TABLE "measurements" ADD COLUMN "drawn_by" text DEFAULT 'office' NOT NULL;--> statement-breakpoint
ALTER TABLE "website_requests" ADD COLUMN "estimate_id" uuid;--> statement-breakpoint
ALTER TABLE "website_requests" ADD COLUMN "measurement_id" uuid;--> statement-breakpoint
ALTER TABLE "website_requests" ADD COLUMN "phone_match_customer_id" uuid;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_verified_by_id_employees_id_fk" FOREIGN KEY ("verified_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_requests" ADD CONSTRAINT "website_requests_estimate_id_estimates_id_fk" FOREIGN KEY ("estimate_id") REFERENCES "public"."estimates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_requests" ADD CONSTRAINT "website_requests_measurement_id_measurements_id_fk" FOREIGN KEY ("measurement_id") REFERENCES "public"."measurements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_requests" ADD CONSTRAINT "website_requests_phone_match_customer_id_customers_id_fk" FOREIGN KEY ("phone_match_customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;