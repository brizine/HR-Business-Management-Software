ALTER TABLE "companies" ADD COLUMN "deleting_on" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "deleting_off_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "deleting_auto_off" text DEFAULT 'hour' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "deleting_by_name" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "deleting_since" timestamp with time zone;