ALTER TABLE "invoice_lines" ADD COLUMN "service_date" date;--> statement-breakpoint
-- Existing invoices: a line from a work order gets that work order's date. An invoice of one work order: all its
-- lines (not late fees); several: the line that starts with the work order's day ("Sat, Nov 28: …").
UPDATE "invoice_lines" l SET "service_date" = one.on
FROM (
  SELECT v.invoice_id, min(coalesce(v.date, (v.completed_at at time zone 'UTC')::date)) AS on
  FROM "visits" v WHERE v.invoice_id IS NOT NULL
  GROUP BY v.invoice_id HAVING count(*) = 1
) one
WHERE l.invoice_id = one.invoice_id AND l.is_late_fee = false AND l.service_date IS NULL;--> statement-breakpoint
UPDATE "invoice_lines" l SET "service_date" = v.date
FROM "visits" v
WHERE v.invoice_id = l.invoice_id AND v.date IS NOT NULL AND l.is_late_fee = false AND l.service_date IS NULL
  AND l.description LIKE to_char(v.date, 'Dy, Mon FMDD') || ': %';--> statement-breakpoint
-- A level billing agreement's invoices: the day each was billed.
UPDATE "invoice_lines" l SET "service_date" = i.issue_date
FROM "invoices" i
WHERE i.id = l.invoice_id AND i.level_agreement_id IS NOT NULL AND l.is_late_fee = false AND l.service_date IS NULL;
