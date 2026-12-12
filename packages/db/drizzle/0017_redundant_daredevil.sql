ALTER TABLE "server" ADD COLUMN "runtime" text;--> statement-breakpoint
ALTER TABLE "server" ADD COLUMN "socket_path" text;--> statement-breakpoint
ALTER TABLE "server" ADD COLUMN "last_probe_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "server" ADD COLUMN "last_probe_error" text;