ALTER TABLE "companies" ADD COLUMN "portal_request_options" jsonb;--> statement-breakpoint
ALTER TABLE "service_types" ADD COLUMN "portal_request" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "website_requests" ADD COLUMN "service_type_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "website_requests" ADD COLUMN "preferred_date" date;--> statement-breakpoint
ALTER TABLE "website_requests" ADD COLUMN "retreat_visit_id" uuid;--> statement-breakpoint
ALTER TABLE "website_requests" ADD COLUMN "visit_id" uuid;--> statement-breakpoint
ALTER TABLE "website_requests" ADD COLUMN "photos" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "website_requests" ADD COLUMN "price_cents" integer;--> statement-breakpoint
ALTER TABLE "website_requests" ADD CONSTRAINT "website_requests_retreat_visit_id_visits_id_fk" FOREIGN KEY ("retreat_visit_id") REFERENCES "public"."visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_requests" ADD CONSTRAINT "website_requests_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE set null ON UPDATE no action;