CREATE TABLE "panel_backup" (
	"id" text PRIMARY KEY NOT NULL,
	"status" "backup_status" DEFAULT 'scheduled' NOT NULL,
	"destination" "backup_destination" DEFAULT 'local' NOT NULL,
	"storage_path" text,
	"size_bytes" bigint,
	"checksum" text,
	"key_fingerprint" text,
	"version" text,
	"verified_at" timestamp with time zone,
	"note" text,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "panel_backup_created_idx" ON "panel_backup" USING btree ("created_at");