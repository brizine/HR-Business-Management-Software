ALTER TABLE "customers" ALTER COLUMN "autopay" SET DEFAULT true;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "preferred_payment" text DEFAULT 'autopay' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_payments" ADD COLUMN "batch_id" uuid;--> statement-breakpoint
ALTER TABLE "prepayments" ADD COLUMN "service_type_ids" uuid[] DEFAULT ARRAY[]::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "prepayments" ADD COLUMN "package_ids" uuid[] DEFAULT ARRAY[]::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "prepayments" ADD COLUMN "property_ids" uuid[] DEFAULT ARRAY[]::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "prepayments" ADD COLUMN "discount_until" date;--> statement-breakpoint
ALTER TABLE "prepayments" ADD COLUMN "batch_id" uuid;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "preferred_payment" text;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "payment_method_id" uuid;--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_payment_method_id_customer_payment_methods_id_fk" FOREIGN KEY ("payment_method_id") REFERENCES "public"."customer_payment_methods"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_payments_batch_idx" ON "invoice_payments" USING btree ("batch_id");--> statement-breakpoint
-- Existing customers: on autopay stay on Autopay; a card saved without autopay is "card on file"; otherwise the way
-- their latest payment came in; with none of that, the company default (Autopay), which charges nothing until a card
-- or bank account is on file. The autopay switch follows the preferred payment.
UPDATE "customers" c SET "preferred_payment" = CASE
  WHEN c."autopay" THEN 'autopay'
  WHEN EXISTS (SELECT 1 FROM "customer_payment_methods" m WHERE m."customer_id" = c."id") THEN 'card'
  ELSE COALESCE((
    SELECT CASE p."method" WHEN 'check' THEN 'check' WHEN 'cash' THEN 'cash' WHEN 'other' THEN 'other' WHEN 'card' THEN 'online' WHEN 'ach' THEN 'online' END
    FROM "invoice_payments" p
    WHERE p."customer_id" = c."id" AND p."status" = 'completed' AND p."method" <> 'prepaid'
    ORDER BY p."received_on" DESC, p."created_at" DESC LIMIT 1
  ), 'autopay')
END;--> statement-breakpoint
UPDATE "customers" SET "autopay" = ("preferred_payment" = 'autopay');
