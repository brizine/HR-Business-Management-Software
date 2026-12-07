CREATE TABLE "website_tips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"body" text NOT NULL,
	"seasons" text[] DEFAULT '{}'::text[] NOT NULL,
	"service" text,
	"published" boolean DEFAULT true NOT NULL,
	"confirm_note" text,
	"updated_by_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "website_tips_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "website_tips" ADD CONSTRAINT "website_tips_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_tips" ADD CONSTRAINT "website_tips_updated_by_id_employees_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "website_tips_company_slug_key" ON "website_tips" USING btree ("company_id","slug");