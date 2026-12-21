ALTER TABLE "properties" ADD COLUMN "property_type" text DEFAULT 'Residential';--> statement-breakpoint
-- Each property's type from its current bill-to (a business's properties Commercial, an HOA's HOA); one with no
-- bill-to keeps Residential.
UPDATE "properties" p SET "property_type" = CASE c."kind" WHEN 'commercial' THEN 'Commercial' WHEN 'hoa' THEN 'HOA' ELSE 'Residential' END
FROM "property_assignments" a JOIN "customers" c ON c."id" = a."customer_id"
WHERE a."property_id" = p."id" AND a."role" = 'bill_to' AND a."end_date" IS NULL;
