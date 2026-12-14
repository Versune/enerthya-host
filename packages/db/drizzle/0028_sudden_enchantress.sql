ALTER TABLE "server" ADD COLUMN "serves_domains" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "server" ADD COLUMN "proxy_installed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "server" ADD COLUMN "proxy_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "server" ADD COLUMN "proxy_error" text;