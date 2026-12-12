ALTER TABLE "backup" ADD COLUMN "restore_state" text;--> statement-breakpoint
ALTER TABLE "backup" ADD COLUMN "restored_database" text;--> statement-breakpoint
ALTER TABLE "backup" ADD COLUMN "restored_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "backup" ADD COLUMN "restore_note" text;