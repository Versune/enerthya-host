ALTER TABLE "application" ADD COLUMN "previews_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "preview_domain" text;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "preview_parent_id" text;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "preview_number" integer;--> statement-breakpoint
ALTER TABLE "application" ADD CONSTRAINT "application_preview_parent_id_application_id_fk" FOREIGN KEY ("preview_parent_id") REFERENCES "public"."application"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "application_preview_number_idx" ON "application" USING btree ("preview_parent_id","preview_number");--> statement-breakpoint
CREATE INDEX "application_preview_parent_idx" ON "application" USING btree ("preview_parent_id");