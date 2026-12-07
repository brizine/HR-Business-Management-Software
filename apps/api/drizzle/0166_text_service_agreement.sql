ALTER TABLE "customers" ADD COLUMN "text_service_at" timestamp with time zone;--> statement-breakpoint
-- People who ticked the texts box on the website's request form already agreed to texts about their service:
-- put that on their record, with the day they ticked it and the words beside the box.
UPDATE "customers" c SET "text_service_at" = r.at
FROM (SELECT customer_id, min(coalesce(text_consent_at, created_at)) AS at FROM "website_requests"
      WHERE text_consent AND customer_id IS NOT NULL AND status <> 'spam' GROUP BY customer_id) r
WHERE r.customer_id = c.id AND c.text_service_at IS NULL AND c.text_opt_out_at IS NULL;
--> statement-breakpoint
INSERT INTO "customer_consents" ("company_id", "customer_id", "kind", "granted", "source", "wording", "method", "created_at")
SELECT c.company_id, c.id, 'text_service', true, 'website',
       (SELECT r.text_consent_wording FROM "website_requests" r WHERE r.customer_id = c.id AND r.text_consent ORDER BY r.created_at LIMIT 1),
       'Ticked the texts box on the request form', c.text_service_at
FROM "customers" c
WHERE c.text_service_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "customer_consents" k WHERE k.customer_id = c.id AND k.kind = 'text_service');
