ALTER TABLE "jobs" ADD COLUMN "sections" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "closing" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- What a template listed as its requirements becomes the first section of its posting.
UPDATE "jobs" SET "sections" = jsonb_build_array(jsonb_build_object('id', 'requirements', 'heading', 'Requirements for Employment', 'list', true, 'text', "requirements")) WHERE btrim("requirements") <> '' AND "sections" = '[]'::jsonb;
