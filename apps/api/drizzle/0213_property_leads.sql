-- Properties get a third status like customers: Lead (not being serviced yet). A property whose current bill-to is a
-- lead, with no work order open, on site or on hold there, is a Lead now. Inactive (cancelled) ones stay as they are.
UPDATE "properties" p SET "status" = 'lead', "updated_at" = now()
WHERE p."status" = 'active'
  AND EXISTS (
    SELECT 1 FROM "property_assignments" pa JOIN "customers" c ON c."id" = pa."customer_id"
    WHERE pa."property_id" = p."id" AND pa."role" = 'bill_to' AND pa."end_date" IS NULL AND c."status" = 'lead'
  )
  AND NOT EXISTS (SELECT 1 FROM "visits" v WHERE v."property_id" = p."id" AND v."status" IN ('open', 'on_site', 'held'));
