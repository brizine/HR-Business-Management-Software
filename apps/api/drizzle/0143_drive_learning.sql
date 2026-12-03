CREATE TABLE "drive_learning" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"method" text NOT NULL,
	"model" jsonb NOT NULL,
	"fitted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dispatch_routes" ADD COLUMN "learned_seconds" integer;--> statement-breakpoint
ALTER TABLE "dispatch_routes" ADD COLUMN "end_base_seconds" integer;--> statement-breakpoint
ALTER TABLE "dispatch_stops" ADD COLUMN "base_seconds" integer;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "planned_base_seconds" integer;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "planned_measured" text;--> statement-breakpoint
ALTER TABLE "drive_learning" ADD CONSTRAINT "drive_learning_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "drive_learning_company_method_idx" ON "drive_learning" USING btree ("company_id","method");