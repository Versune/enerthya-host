ALTER TABLE "user" ADD COLUMN "install_owner" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "user_install_owner_idx" ON "user" USING btree ("install_owner") WHERE "user"."install_owner";--> statement-breakpoint
UPDATE "user" SET "install_owner" = true WHERE "id" = (
  SELECT "member"."user_id"
  FROM "member"
  INNER JOIN "organization" ON "organization"."id" = "member"."organization_id"
  ORDER BY "organization"."created_at" ASC
  LIMIT 1
);
--> statement-breakpoint
UPDATE "user" SET "install_owner" = true
WHERE "install_owner" = false
  AND NOT EXISTS (SELECT 1 FROM "user" WHERE "install_owner" = true)
  AND "id" = (SELECT "id" FROM "user" ORDER BY "created_at" ASC LIMIT 1);
