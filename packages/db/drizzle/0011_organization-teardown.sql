CREATE TABLE "organization_teardown" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"manifest" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_teardown_organization_id_unique" UNIQUE("organization_id")
);
