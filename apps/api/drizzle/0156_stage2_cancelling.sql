ALTER TABLE "cancellations" ADD COLUMN "property_package_id" uuid;--> statement-breakpoint
ALTER TABLE "cancellations" ADD COLUMN "effects" jsonb;--> statement-breakpoint
ALTER TABLE "cancellations" ADD COLUMN "money_handled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cancellations" ADD COLUMN "money_handled_by_id" uuid;--> statement-breakpoint
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_property_package_id_property_packages_id_fk" FOREIGN KEY ("property_package_id") REFERENCES "public"."property_packages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_money_handled_by_id_employees_id_fk" FOREIGN KEY ("money_handled_by_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cancellations_package_idx" ON "cancellations" USING btree ("property_package_id");