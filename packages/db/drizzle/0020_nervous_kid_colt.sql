ALTER TABLE "domain" ADD COLUMN "certificate_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "domain" ADD COLUMN "status_detail" text;--> statement-breakpoint
ALTER TABLE "domain" ADD COLUMN "last_checked_at" timestamp with time zone;