CREATE TABLE "office_mail_left_out" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"from_email" text NOT NULL,
	"from_name" text,
	"subject" text DEFAULT '' NOT NULL,
	"why" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customer_emails" ADD COLUMN "via" text;--> statement-breakpoint
ALTER TABLE "office_mail_left_out" ADD CONSTRAINT "office_mail_left_out_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "office_mail_left_out_idx" ON "office_mail_left_out" USING btree ("company_id","at");--> statement-breakpoint
CREATE INDEX "customer_emails_message_idx" ON "customer_emails" USING btree ("company_id","message_id");