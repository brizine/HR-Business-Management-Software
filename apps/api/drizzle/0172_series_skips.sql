ALTER TABLE "visit_series" ADD COLUMN "skip_dates" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "visit_series" ADD COLUMN "skip_holidays" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "visit_series" ADD COLUMN "skip_move" boolean DEFAULT true NOT NULL;