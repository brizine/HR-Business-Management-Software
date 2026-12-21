ALTER TABLE "invoices" ADD COLUMN "bigcapital_void" jsonb;--> statement-breakpoint
ALTER TABLE "prepayments" ADD COLUMN "bigcapital_in_2400" boolean DEFAULT false NOT NULL;