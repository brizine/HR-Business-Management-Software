CREATE TABLE "role_notification_preferences" (
	"company_id" uuid NOT NULL,
	"role" text NOT NULL,
	"key" text NOT NULL,
	"app" boolean DEFAULT true NOT NULL,
	"email" text DEFAULT 'no_app' NOT NULL,
	"sms" text DEFAULT 'never' NOT NULL,
	CONSTRAINT "role_notification_preferences_company_id_role_key_pk" PRIMARY KEY("company_id","role","key")
);
--> statement-breakpoint
ALTER TABLE "role_notification_preferences" ADD CONSTRAINT "role_notification_preferences_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Until now the settings page saved every category whenever one changed, so most people have a row per category
-- that only repeats the standard. Those rows would hide their role's settings (a person's own setting comes first),
-- so they go: nothing changes for anyone today, since no role has settings yet.
DELETE FROM "notification_preferences" WHERE "category" NOT LIKE '%.%' AND "app" = true AND "email" = 'no_app' AND "sms" = 'never';
