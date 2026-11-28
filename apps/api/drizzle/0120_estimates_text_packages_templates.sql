CREATE TABLE "estimate_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"title" text,
	"package_id" uuid,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"customer_notes" text,
	"terms" text,
	"valid_days" integer,
	"deposit_mode" text DEFAULT 'default' NOT NULL,
	"deposit_kind" text,
	"deposit_value" double precision,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "estimate_lines" ADD COLUMN "package_id" uuid;--> statement-breakpoint
ALTER TABLE "estimate_lines" ADD COLUMN "package_round_id" uuid;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "texted_to" text;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "texted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "sent_via" text[];--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "reminders_sent" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "last_reminded_on" date;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "property_package_id" uuid;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "estimate_id" uuid;--> statement-breakpoint
ALTER TABLE "estimate_templates" ADD CONSTRAINT "estimate_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimate_templates" ADD CONSTRAINT "estimate_templates_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."packages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimate_templates" ADD CONSTRAINT "estimate_templates_created_by_id_employees_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "estimate_templates_company_idx" ON "estimate_templates" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "estimate_lines" ADD CONSTRAINT "estimate_lines_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."packages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimate_lines" ADD CONSTRAINT "estimate_lines_package_round_id_package_lines_id_fk" FOREIGN KEY ("package_round_id") REFERENCES "public"."package_lines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_property_package_id_property_packages_id_fk" FOREIGN KEY ("property_package_id") REFERENCES "public"."property_packages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_estimate_id_estimates_id_fk" FOREIGN KEY ("estimate_id") REFERENCES "public"."estimates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Crewdesk's own estimate text, where nobody changed it: each service's price per application instead of the total.
UPDATE "templates" SET "body" = 'Hi {{CUSTOMER_FIRST_NAME}}, here''s your estimate from {{COMPANY_NAME}}: {{ESTIMATE_PRICES}}. See it and accept it here: {{ESTIMATE_LINK}}'
WHERE "system_key" = 'estimate_text' AND "body" = 'Hi {{CUSTOMER_FIRST_NAME}}, here''s your estimate from {{COMPANY_NAME}} for {{ESTIMATE_TOTAL}}. See it and accept it here: {{ESTIMATE_LINK}}';--> statement-breakpoint
-- Estimates already sent went by email.
UPDATE "estimates" SET "sent_via" = ARRAY['email'] WHERE "sent_at" IS NOT NULL AND "emailed_to" IS NOT NULL AND "sent_via" IS NULL;
