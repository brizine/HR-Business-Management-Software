ALTER TABLE "companies" ADD COLUMN "previsit" jsonb;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "notified_for" date;--> statement-breakpoint
CREATE TABLE "previsit_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"change" text NOT NULL,
	"vars" jsonb,
	"for_date" date,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued_by" uuid,
	"source" text DEFAULT 'auto' NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"override" boolean DEFAULT false NOT NULL,
	"result" jsonb,
	"skipped" text
);--> statement-breakpoint
CREATE TABLE "previsit_days" (
	"company_id" uuid NOT NULL,
	"date" date NOT NULL,
	"auto_at" timestamp with time zone,
	"sweep_at" timestamp with time zone,
	"held_until" timestamp with time zone,
	"held_by" uuid,
	CONSTRAINT "previsit_days_company_id_date_pk" PRIMARY KEY("company_id","date")
);--> statement-breakpoint
ALTER TABLE "previsit_notices" ADD CONSTRAINT "previsit_notices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "previsit_notices" ADD CONSTRAINT "previsit_notices_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "previsit_notices" ADD CONSTRAINT "previsit_notices_queued_by_employees_id_fk" FOREIGN KEY ("queued_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "previsit_notices" ADD CONSTRAINT "previsit_notices_sent_by_employees_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "previsit_days" ADD CONSTRAINT "previsit_days_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "previsit_days" ADD CONSTRAINT "previsit_days_held_by_employees_id_fk" FOREIGN KEY ("held_by") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "previsit_notices_visit_idx" ON "previsit_notices" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "previsit_notices_due_idx" ON "previsit_notices" USING btree ("company_id","sent_at");
