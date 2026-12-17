CREATE TABLE "runtime_log_cursor" (
	"container_id" text PRIMARY KEY NOT NULL,
	"last_timestamp" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "runtime_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"application_id" text NOT NULL,
	"container_id" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"message" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "registry_host" text;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "registry_username" text;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "registry_token_encrypted" text;--> statement-breakpoint
ALTER TABLE "runtime_log" ADD CONSTRAINT "runtime_log_application_id_application_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."application"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "runtime_log_application_at_idx" ON "runtime_log" USING btree ("application_id","at");--> statement-breakpoint
CREATE INDEX "runtime_log_at_idx" ON "runtime_log" USING btree ("at");