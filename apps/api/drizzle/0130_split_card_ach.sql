-- Preferred payment: card and ACH are separate now ("autopay" is autopay by card, "autopay_ach" by bank account;
-- "card" and "ach" are on file, charged by the office). A customer's autopay or on-file choice follows the kind of
-- their default saved method (else their oldest one).
UPDATE "customers" AS c
SET "preferred_payment" = CASE c."preferred_payment" WHEN 'autopay' THEN 'autopay_ach' ELSE 'ach' END
WHERE c."preferred_payment" IN ('autopay', 'card')
  AND (
    SELECT m."type" FROM "customer_payment_methods" AS m
    WHERE m."customer_id" = c."id"
    ORDER BY m."is_default" DESC, m."created_at" ASC
    LIMIT 1
  ) = 'ach';
--> statement-breakpoint
-- A property's own choice follows the method it pays with, else its bill-to customer's default.
UPDATE "properties" AS p
SET "preferred_payment" = CASE p."preferred_payment" WHEN 'autopay' THEN 'autopay_ach' ELSE 'ach' END
WHERE p."preferred_payment" IN ('autopay', 'card')
  AND COALESCE(
    (SELECT m."type" FROM "customer_payment_methods" AS m WHERE m."id" = p."payment_method_id"),
    (
      SELECT m."type" FROM "property_assignments" AS a
      JOIN "customer_payment_methods" AS m ON m."customer_id" = a."customer_id"
      WHERE a."property_id" = p."id" AND a."role" = 'bill_to' AND a."end_date" IS NULL
      ORDER BY m."is_default" DESC, m."created_at" ASC
      LIMIT 1
    )
  ) = 'ach';
