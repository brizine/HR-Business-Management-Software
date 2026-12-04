ALTER TABLE "customer_emails" ADD COLUMN "direction" text DEFAULT 'in' NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD COLUMN "to_name" text;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD COLUMN "by_id" uuid;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD COLUMN "in_reply_to_id" uuid;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD COLUMN "message_id" text;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD COLUMN "refs" text;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD CONSTRAINT "customer_emails_by_id_employees_id_fk" FOREIGN KEY ("by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_emails" ADD CONSTRAINT "customer_emails_in_reply_to_id_customer_emails_id_fk" FOREIGN KEY ("in_reply_to_id") REFERENCES "public"."customer_emails"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_emails_reply_idx" ON "customer_emails" USING btree ("in_reply_to_id");