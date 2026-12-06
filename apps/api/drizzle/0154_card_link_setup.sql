ALTER TABLE "payment_setup_links" ADD COLUMN "last_setup_id" text;--> statement-breakpoint
ALTER TABLE "payment_setup_links" ADD COLUMN "autopay_when_confirmed" boolean;