ALTER TABLE "chemical_mix_items" ADD COLUMN "entered" jsonb;--> statement-breakpoint
ALTER TABLE "product_rates" ADD COLUMN "entered" jsonb;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "label_max_entered" jsonb;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "purchase_size_entered" jsonb;