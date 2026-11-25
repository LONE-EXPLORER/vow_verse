-- Reversible rollback for 0008_drive_imports.
-- Drops RLS policies (if applied), foreign keys, tables, and enums in reverse order.

DROP POLICY IF EXISTS "import_items_tenant_isolation" ON "import_items";
DROP POLICY IF EXISTS "import_jobs_tenant_isolation" ON "import_jobs";

ALTER TABLE IF EXISTS "import_items" DROP CONSTRAINT IF EXISTS "import_items_photo_id_fkey";
ALTER TABLE IF EXISTS "import_items" DROP CONSTRAINT IF EXISTS "import_items_gallery_id_fkey";
ALTER TABLE IF EXISTS "import_items" DROP CONSTRAINT IF EXISTS "import_items_job_id_fkey";
ALTER TABLE IF EXISTS "import_items" DROP CONSTRAINT IF EXISTS "import_items_tenant_id_fkey";

ALTER TABLE IF EXISTS "import_jobs" DROP CONSTRAINT IF EXISTS "import_jobs_photographer_id_fkey";
ALTER TABLE IF EXISTS "import_jobs" DROP CONSTRAINT IF EXISTS "import_jobs_gallery_id_fkey";
ALTER TABLE IF EXISTS "import_jobs" DROP CONSTRAINT IF EXISTS "import_jobs_tenant_id_fkey";

DROP TABLE IF EXISTS "import_items";
DROP TABLE IF EXISTS "import_jobs";

DROP TYPE IF EXISTS "ImportItemStatus";
DROP TYPE IF EXISTS "ImportJobStatus";
