ALTER TABLE "customer_consents" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "customer_consents" ADD COLUMN "customer_contact_id" uuid;--> statement-breakpoint
ALTER TABLE "customer_consents" ADD COLUMN "property_contact_id" uuid;--> statement-breakpoint
ALTER TABLE "customer_contacts" ADD COLUMN "other_phone" text;--> statement-breakpoint
ALTER TABLE "customer_contacts" ADD COLUMN "notify" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_contacts" ADD COLUMN "text_service_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customer_contacts" ADD COLUMN "text_opt_out_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "property_contacts" ADD COLUMN "text_service_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customer_consents" ADD CONSTRAINT "customer_consents_customer_contact_id_customer_contacts_id_fk" FOREIGN KEY ("customer_contact_id") REFERENCES "public"."customer_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_consents" ADD CONSTRAINT "customer_consents_property_contact_id_property_contacts_id_fk" FOREIGN KEY ("property_contact_id") REFERENCES "public"."property_contacts"("id") ON DELETE set null ON UPDATE no action;