CREATE TABLE "prepay_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"season_year" integer NOT NULL,
	"template_id" uuid,
	"discount_kind" text DEFAULT 'percent' NOT NULL,
	"discount_value" double precision NOT NULL,
	"deadline" date NOT NULL,
	"via" text[] NOT NULL,
	"tag_name" text NOT NULL,
	"email_subject" text NOT NULL,
	"email_body" text NOT NULL,
	"text_body" text NOT NULL,
	"recipients" jsonb,
	"sending_at" timestamp with time zone,
	"sent_done_at" timestamp with time zone,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "prepay_offer_id" uuid;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "prepay_discount_kind" text;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "prepay_discount_value" double precision;--> statement-breakpoint
ALTER TABLE "prepay_offers" ADD CONSTRAINT "prepay_offers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prepay_offers" ADD CONSTRAINT "prepay_offers_template_id_estimate_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."estimate_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prepay_offers" ADD CONSTRAINT "prepay_offers_created_by_id_employees_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prepay_offers_company_idx" ON "prepay_offers" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_prepay_offer_id_prepay_offers_id_fk" FOREIGN KEY ("prepay_offer_id") REFERENCES "public"."prepay_offers"("id") ON DELETE set null ON UPDATE no action;