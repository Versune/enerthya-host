CREATE TYPE "public"."deployment_service_status" AS ENUM('pending', 'building', 'starting', 'healthy', 'failed', 'stopped');--> statement-breakpoint
CREATE TABLE "deployment_service" (
	"id" text PRIMARY KEY NOT NULL,
	"deployment_id" text NOT NULL,
	"service" text NOT NULL,
	"container_id" text,
	"status" "deployment_service_status" DEFAULT 'pending' NOT NULL,
	"healthcheck_url" text,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "deployment_service" ADD CONSTRAINT "deployment_service_deployment_id_deployment_id_fk" FOREIGN KEY ("deployment_id") REFERENCES "public"."deployment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "deployment_service_key_idx" ON "deployment_service" USING btree ("deployment_id","service");