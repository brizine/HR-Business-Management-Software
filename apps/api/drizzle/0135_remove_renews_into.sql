ALTER TABLE "packages" DROP CONSTRAINT "packages_renews_into_id_packages_id_fk";
--> statement-breakpoint
ALTER TABLE "packages" DROP COLUMN "renews_into_id";