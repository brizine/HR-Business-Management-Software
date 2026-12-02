ALTER TABLE "service_types" ADD COLUMN "kind" text DEFAULT 'service' NOT NULL;--> statement-breakpoint
ALTER TABLE "service_types" ADD COLUMN "unit" text;