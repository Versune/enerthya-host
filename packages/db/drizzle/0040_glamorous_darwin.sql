CREATE TABLE "cli_login_code" (
	"id" text PRIMARY KEY NOT NULL,
	"code_hash" text NOT NULL,
	"user_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"can_deploy" boolean DEFAULT false NOT NULL,
	"days" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cli_login_code" ADD CONSTRAINT "cli_login_code_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cli_login_code" ADD CONSTRAINT "cli_login_code_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cli_login_code_hash_idx" ON "cli_login_code" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "cli_login_code_expires_idx" ON "cli_login_code" USING btree ("expires_at");