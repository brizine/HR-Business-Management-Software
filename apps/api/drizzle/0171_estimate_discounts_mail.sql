ALTER TABLE "estimates" ADD COLUMN "discount_amount_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "bundle_min" integer;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "bundle_percent" double precision;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "needs_mailing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "estimates" ADD COLUMN "mailed_at" timestamp with time zone;