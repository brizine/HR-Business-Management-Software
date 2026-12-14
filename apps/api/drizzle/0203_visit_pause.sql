ALTER TABLE "visits" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "resumed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "worked_before_minutes" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "pause_reason" text;