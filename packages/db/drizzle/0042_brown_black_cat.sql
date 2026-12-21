ALTER TABLE "application_backup" ADD COLUMN "drill_state" text;--> statement-breakpoint
ALTER TABLE "application_backup" ADD COLUMN "drilled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "application_backup" ADD COLUMN "drill_note" text;