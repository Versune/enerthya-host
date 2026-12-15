CREATE TABLE "server_metric" (
	"server_id" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"cpu_percent" real NOT NULL,
	"memory_used" bigint NOT NULL,
	"memory_limit" bigint NOT NULL,
	CONSTRAINT "server_metric_server_id_at_pk" PRIMARY KEY("server_id","at")
);
--> statement-breakpoint
ALTER TABLE "server_metric" ADD CONSTRAINT "server_metric_server_id_server_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."server"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "server_metric_at_idx" ON "server_metric" USING btree ("at");