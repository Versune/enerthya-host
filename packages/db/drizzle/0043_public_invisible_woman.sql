ALTER TABLE "panel_backup" ADD COLUMN "source_image" text;--> statement-breakpoint
ALTER TABLE "panel_backup" ADD COLUMN "table_counts" jsonb;--> statement-breakpoint
ALTER TABLE "panel_backup" ADD COLUMN "drilled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "panel_backup" ADD COLUMN "drill_state" text;--> statement-breakpoint
ALTER TABLE "panel_backup" ADD COLUMN "drill_note" text;