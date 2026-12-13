ALTER TABLE "service_types" ADD COLUMN "online_pricing" text DEFAULT 'same' NOT NULL;--> statement-breakpoint
ALTER TABLE "service_types" ADD COLUMN "online_percent" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "service_types" ADD COLUMN "online_matrix" jsonb;