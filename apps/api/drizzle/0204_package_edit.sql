ALTER TABLE "property_package_rounds" ADD COLUMN "renews_included" boolean;--> statement-breakpoint
ALTER TABLE "tech_notes" ADD COLUMN "package_round_ids" uuid[] DEFAULT ARRAY[]::uuid[] NOT NULL;