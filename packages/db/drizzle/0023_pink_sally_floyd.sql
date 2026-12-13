CREATE TABLE "sent_notice" (
	"id" text PRIMARY KEY NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "domain" ADD COLUMN "failing_since" timestamp with time zone;--> statement-breakpoint
-- Until now a channel could only hear about deployments, and nobody chose that.
UPDATE "notification_channel" SET "events" = '["deployment.failed", "backup.failed", "domain.failed"]' WHERE "events" = '["deployment.failed"]';
