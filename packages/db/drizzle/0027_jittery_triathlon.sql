CREATE TABLE "application_metric" (
	"application_id" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"cpu_percent" real NOT NULL,
	"memory_used" bigint NOT NULL,
	"memory_limit" bigint NOT NULL,
	CONSTRAINT "application_metric_application_id_at_pk" PRIMARY KEY("application_id","at")
);
--> statement-breakpoint
CREATE TABLE "host_metric" (
	"at" timestamp with time zone PRIMARY KEY NOT NULL,
	"cpu_percent" real NOT NULL,
	"memory_used" bigint NOT NULL,
	"memory_limit" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "application_metric" ADD CONSTRAINT "application_metric_application_id_application_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."application"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_metric_at_idx" ON "application_metric" USING btree ("at");