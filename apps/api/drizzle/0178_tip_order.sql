ALTER TABLE "website_tips" ADD COLUMN "position" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- The tips a company already keeps start out in the order its website has been listing them: the ones for the
-- season of the day first, then the rest, each by title. From here on the order is the office's own (dragged on
-- Marketing → Website → Lawn Tips), and the site lists the tips in exactly that order.
UPDATE "website_tips" AS t
SET "position" = r.n
FROM (
  SELECT "id", row_number() OVER (
    PARTITION BY "company_id"
    ORDER BY (CASE WHEN (CASE WHEN extract(month FROM now()) IN (3, 4, 5) THEN 'spring'
                              WHEN extract(month FROM now()) IN (6, 7, 8) THEN 'summer'
                              WHEN extract(month FROM now()) IN (9, 10, 11) THEN 'fall'
                              ELSE 'winter' END) = ANY("seasons") THEN 0 ELSE 1 END), "title"
  ) AS n
  FROM "website_tips"
) AS r
WHERE r."id" = t."id";
