CREATE TABLE "portal_offer_views" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"offer_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portal_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"title" text NOT NULL,
	"blurb" text,
	"service_type_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"mode" text DEFAULT 'approval' NOT NULL,
	"discount_kind" text DEFAULT 'none' NOT NULL,
	"discount_value" integer DEFAULT 0 NOT NULL,
	"discount_until" date,
	"tag_ids" uuid[] DEFAULT ARRAY[]::uuid[] NOT NULL,
	"map_codes" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"package_ids" uuid[] DEFAULT ARRAY[]::uuid[] NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "website_requests" ADD COLUMN "offer_id" uuid;--> statement-breakpoint
ALTER TABLE "website_requests" ADD COLUMN "offer_price_cents" integer;--> statement-breakpoint
ALTER TABLE "website_requests" ADD COLUMN "offer_discount_cents" integer;--> statement-breakpoint
ALTER TABLE "portal_offer_views" ADD CONSTRAINT "portal_offer_views_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_offer_views" ADD CONSTRAINT "portal_offer_views_offer_id_portal_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."portal_offers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_offer_views" ADD CONSTRAINT "portal_offer_views_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_offer_views" ADD CONSTRAINT "portal_offer_views_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_offers" ADD CONSTRAINT "portal_offers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_offers" ADD CONSTRAINT "portal_offers_service_type_id_service_types_id_fk" FOREIGN KEY ("service_type_id") REFERENCES "public"."service_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_offers" ADD CONSTRAINT "portal_offers_created_by_id_employees_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "portal_offer_views_once_idx" ON "portal_offer_views" USING btree ("offer_id","property_id");--> statement-breakpoint
CREATE INDEX "portal_offers_company_idx" ON "portal_offers" USING btree ("company_id","ends_on");--> statement-breakpoint
ALTER TABLE "website_requests" ADD CONSTRAINT "website_requests_offer_id_portal_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."portal_offers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "website_requests_offer_idx" ON "website_requests" USING btree ("offer_id","property_id") WHERE "website_requests"."offer_id" is not null;