ALTER TABLE "customer_emails" ADD COLUMN "trashed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD COLUMN "trashed_by_id" uuid;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD CONSTRAINT "customer_emails_trashed_by_id_employees_id_fk" FOREIGN KEY ("trashed_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- What the office had set aside goes to the Trash, and so back on its customer's timeline: the Trash only takes an email off the Emails page.
UPDATE "customer_emails" SET "status" = 'received', "trashed_at" = now() WHERE "status" = 'discarded';
