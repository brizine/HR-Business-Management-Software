CREATE TABLE "estimate_layouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"layout" jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_text_default" boolean DEFAULT false NOT NULL,
	"created_by_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "estimate_templates" ADD COLUMN "layout_id" uuid;--> statement-breakpoint
ALTER TABLE "estimate_templates" ADD COLUMN "text_layout_id" uuid;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "layout_id" uuid;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "text_layout_id" uuid;--> statement-breakpoint
ALTER TABLE "prepay_offers" ADD COLUMN "layout_id" uuid;--> statement-breakpoint
ALTER TABLE "prepay_offers" ADD COLUMN "text_layout_id" uuid;--> statement-breakpoint
ALTER TABLE "estimate_layouts" ADD CONSTRAINT "estimate_layouts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimate_layouts" ADD CONSTRAINT "estimate_layouts_created_by_id_employees_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "estimate_layouts_company_idx" ON "estimate_layouts" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "estimate_templates" ADD CONSTRAINT "estimate_templates_layout_id_estimate_layouts_id_fk" FOREIGN KEY ("layout_id") REFERENCES "public"."estimate_layouts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimate_templates" ADD CONSTRAINT "estimate_templates_text_layout_id_estimate_layouts_id_fk" FOREIGN KEY ("text_layout_id") REFERENCES "public"."estimate_layouts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_layout_id_estimate_layouts_id_fk" FOREIGN KEY ("layout_id") REFERENCES "public"."estimate_layouts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_text_layout_id_estimate_layouts_id_fk" FOREIGN KEY ("text_layout_id") REFERENCES "public"."estimate_layouts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prepay_offers" ADD CONSTRAINT "prepay_offers_layout_id_estimate_layouts_id_fk" FOREIGN KEY ("layout_id") REFERENCES "public"."estimate_layouts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prepay_offers" ADD CONSTRAINT "prepay_offers_text_layout_id_estimate_layouts_id_fk" FOREIGN KEY ("text_layout_id") REFERENCES "public"."estimate_layouts"("id") ON DELETE set null ON UPDATE no action;