-- A product's targets become a list, ticked from the company's list: its old text is split at commas, semicolons and new lines.
ALTER TABLE "products" ADD COLUMN "targets_list" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
UPDATE "products" SET "targets_list" = array(SELECT btrim(x) FROM unnest(regexp_split_to_array("targets", '[,;\n]+')) AS x WHERE btrim(x) <> '') WHERE "targets" IS NOT NULL AND btrim("targets") <> '';--> statement-breakpoint
ALTER TABLE "products" DROP COLUMN "targets";--> statement-breakpoint
ALTER TABLE "products" RENAME COLUMN "targets_list" TO "targets";--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "pest_targets" text[];
