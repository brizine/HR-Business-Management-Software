CREATE TABLE "day_closeouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"date" date NOT NULL,
	"closed_by_id" uuid,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text,
	"summary" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "kind" text DEFAULT 'service' NOT NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "callback_of_id" uuid;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "callback_reason" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "times_edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "times_edited_by_id" uuid;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "times_note" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "recorded_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "recorded_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "day_closeouts" ADD CONSTRAINT "day_closeouts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_closeouts" ADD CONSTRAINT "day_closeouts_closed_by_id_employees_id_fk" FOREIGN KEY ("closed_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "day_closeouts_day_idx" ON "day_closeouts" USING btree ("company_id","date");--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_callback_of_id_visits_id_fk" FOREIGN KEY ("callback_of_id") REFERENCES "public"."visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_times_edited_by_id_employees_id_fk" FOREIGN KEY ("times_edited_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "visits_callback_of_idx" ON "visits" USING btree ("callback_of_id");