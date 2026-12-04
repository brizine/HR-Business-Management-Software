ALTER TABLE "customer_emails" ADD COLUMN "about_type" text;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD COLUMN "about_id" uuid;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD COLUMN "about_label" text;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD COLUMN "cc" text;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD COLUMN "attached" text;