ALTER TABLE "companies" ADD COLUMN "credit_number_floor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "prepayment_number_floor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_credits" ADD COLUMN "bigcapital_void" jsonb;--> statement-breakpoint
ALTER TABLE "prepayments" ADD COLUMN "bigcapital_void_journal_id" text;