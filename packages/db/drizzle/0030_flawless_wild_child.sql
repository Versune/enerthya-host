CREATE TABLE "application_backup" (
	"id" text PRIMARY KEY NOT NULL,
	"application_id" text NOT NULL,
	"status" "backup_status" DEFAULT 'scheduled' NOT NULL,
	"destination" "backup_destination" DEFAULT 'local' NOT NULL,
	"storage_path" text,
	"size_bytes" bigint,
	"folders" jsonb,
	"verified_at" timestamp with time zone,
	"restore_state" text,
	"restored_at" timestamp with time zone,
	"restore_note" text,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "backup_interval_hours" integer;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "backup_retention_days" integer;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "last_backup_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "application_backup" ADD CONSTRAINT "application_backup_application_id_application_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."application"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_backup_application_idx" ON "application_backup" USING btree ("application_id","created_at");