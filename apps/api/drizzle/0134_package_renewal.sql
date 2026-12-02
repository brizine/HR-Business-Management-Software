ALTER TABLE "packages" ADD COLUMN "renewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "property_package_rounds" ADD COLUMN "start_date" date;--> statement-breakpoint
ALTER TABLE "property_package_rounds" ADD COLUMN "end_date" date;--> statement-breakpoint
ALTER TABLE "property_packages" ADD COLUMN "call_to_renew" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "property_packages" ADD COLUMN "renewed_from_id" uuid;--> statement-breakpoint
ALTER TABLE "property_packages" ADD COLUMN "ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "property_packages" ADD CONSTRAINT "property_packages_renewed_from_id_property_packages_id_fk" FOREIGN KEY ("renewed_from_id") REFERENCES "public"."property_packages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Each property's rounds keep the window of their own season (so renewing a package, which moves its dates on, leaves last season's as they were).
UPDATE "property_package_rounds" r SET "start_date" = l."start_date", "end_date" = l."end_date" FROM "package_lines" l WHERE l."id" = r."round_id";
