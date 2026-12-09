CREATE TABLE "prepayment_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"prepayment_id" uuid NOT NULL,
	"stripe_refund_id" text,
	"amount_cents" integer NOT NULL,
	"status" text NOT NULL,
	"refunded_on" date NOT NULL,
	"reference" text,
	"created_by_id" uuid,
	"bigcapital_journal_id" text,
	"bigcapital_journal_cents" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prepayment_refunds" ADD CONSTRAINT "prepayment_refunds_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prepayment_refunds" ADD CONSTRAINT "prepayment_refunds_prepayment_id_prepayments_id_fk" FOREIGN KEY ("prepayment_id") REFERENCES "public"."prepayments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prepayment_refunds" ADD CONSTRAINT "prepayment_refunds_created_by_id_employees_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prepayment_refunds_prepayment_idx" ON "prepayment_refunds" USING btree ("prepayment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "prepayment_refunds_stripe_idx" ON "prepayment_refunds" USING btree ("stripe_refund_id");--> statement-breakpoint
-- Refunds made before each was kept on its own: one for what each prepayment had refunded, on the day it was closed
-- (else today), taking over the one journal it already had in Bigcapital so the books aren't changed by this.
INSERT INTO "prepayment_refunds" ("company_id", "prepayment_id", "amount_cents", "status", "refunded_on", "bigcapital_journal_id", "bigcapital_journal_cents", "created_at")
SELECT pp."company_id", pp."id", pp."refunded_cents", 'succeeded',
  COALESCE((pp."closed_at" AT TIME ZONE c."timezone")::date, (now() AT TIME ZONE c."timezone")::date),
  pp."bigcapital_refund_id", CASE WHEN pp."bigcapital_refund_id" IS NOT NULL THEN pp."bigcapital_refund_cents" END,
  COALESCE(pp."closed_at", now())
FROM "prepayments" pp JOIN "companies" c ON c."id" = pp."company_id"
WHERE pp."refunded_cents" > 0;--> statement-breakpoint
UPDATE "prepayments" SET "bigcapital_refund_id" = NULL, "bigcapital_refund_cents" = 0 WHERE "refunded_cents" > 0;
