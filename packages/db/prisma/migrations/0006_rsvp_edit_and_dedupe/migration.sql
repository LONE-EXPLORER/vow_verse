-- AlterTable
ALTER TABLE "rsvps"
    ADD COLUMN "edit_token_hash" TEXT,
    ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Normalize existing non-null emails before enforcing uniqueness
UPDATE "rsvps"
SET "email" = LOWER(TRIM("email"))
WHERE "email" IS NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "rsvps_edit_token_hash_key" ON "rsvps"("edit_token_hash");

-- CreateIndex (Postgres treats NULL emails as distinct, so guests without email can still RSVP)
CREATE UNIQUE INDEX "rsvps_site_id_email_key" ON "rsvps"("site_id", "email");
