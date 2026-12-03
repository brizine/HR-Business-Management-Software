CREATE TABLE "traffic_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"month" text NOT NULL,
	"lookups" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "traffic_key" text;--> statement-breakpoint
ALTER TABLE "dispatch_routes" ADD COLUMN "traffic_seconds" integer;--> statement-breakpoint
ALTER TABLE "traffic_usage" ADD CONSTRAINT "traffic_usage_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "traffic_usage_company_month_idx" ON "traffic_usage" USING btree ("company_id","month");