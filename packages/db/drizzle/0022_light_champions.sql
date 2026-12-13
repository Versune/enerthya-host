ALTER TABLE "application" ADD COLUMN "memory_mb" integer DEFAULT 512 NOT NULL;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "cpu_millis" integer DEFAULT 1000 NOT NULL;