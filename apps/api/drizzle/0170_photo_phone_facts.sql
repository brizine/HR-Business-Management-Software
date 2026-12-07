ALTER TABLE "visit_files" ADD COLUMN "client_id" text;--> statement-breakpoint
ALTER TABLE "visit_files" ADD COLUMN "taken_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visit_files" ADD COLUMN "lat" double precision;--> statement-breakpoint
ALTER TABLE "visit_files" ADD COLUMN "lng" double precision;--> statement-breakpoint
ALTER TABLE "visit_files" ADD COLUMN "accuracy_m" double precision;--> statement-breakpoint
CREATE UNIQUE INDEX "visit_files_client_idx" ON "visit_files" USING btree ("visit_id","client_id");