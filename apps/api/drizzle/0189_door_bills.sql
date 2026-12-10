ALTER TABLE "invoices" ADD COLUMN "left_at_door_on" date;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "door_bill_printed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "door_bill_cents" integer;