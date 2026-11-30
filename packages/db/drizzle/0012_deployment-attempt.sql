CREATE TABLE "deployment_attempt" (
	"id" text PRIMARY KEY NOT NULL,
	"deployment_id" text NOT NULL,
	"attempt" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"outcome" text
);
--> statement-breakpoint
ALTER TABLE "deployment_attempt" ADD CONSTRAINT "deployment_attempt_deployment_id_deployment_id_fk" FOREIGN KEY ("deployment_id") REFERENCES "public"."deployment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "deployment_attempt_key_idx" ON "deployment_attempt" USING btree ("deployment_id","attempt");--> statement-breakpoint
CREATE INDEX "deployment_attempt_heartbeat_idx" ON "deployment_attempt" USING btree ("heartbeat_at");