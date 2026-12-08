ALTER TABLE "applicants" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "applicants" ADD COLUMN "application" jsonb;--> statement-breakpoint
ALTER TABLE "applicants" ADD COLUMN "signed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "applicants" ADD COLUMN "signed_ip" text;--> statement-breakpoint
ALTER TABLE "applicants" ADD COLUMN "pdf_key" text;--> statement-breakpoint
ALTER TABLE "applicants" ADD COLUMN "pdf_bytes" integer;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "requirements" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "application" jsonb;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "statement" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "general" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "applicants_job_idx" ON "applicants" USING btree ("job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_general_idx" ON "jobs" USING btree ("company_id") WHERE "jobs"."general";