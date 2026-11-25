-- Enforce that sites.owner_id references a real user.
CREATE INDEX "sites_owner_id_idx" ON "sites"("owner_id");
ALTER TABLE "sites" ADD CONSTRAINT "sites_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
