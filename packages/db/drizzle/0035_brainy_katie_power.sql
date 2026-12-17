CREATE TABLE "image_scan" (
	"id" text PRIMARY KEY NOT NULL,
	"application_id" text NOT NULL,
	"image_tag" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"critical" integer DEFAULT 0 NOT NULL,
	"high" integer DEFAULT 0 NOT NULL,
	"medium" integer DEFAULT 0 NOT NULL,
	"low" integer DEFAULT 0 NOT NULL,
	"unknown" integer DEFAULT 0 NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"fixable" integer DEFAULT 0 NOT NULL,
	"findings" jsonb,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "image_scan" ADD CONSTRAINT "image_scan_application_id_application_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."application"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "image_scan_application_idx" ON "image_scan" USING btree ("application_id","created_at");