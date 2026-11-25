-- Applied after Prisma migrations. The API sets app.tenant_id per transaction
-- and drops to the non-superuser vowverse_app role so RLS cannot be bypassed.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vowverse_app') THEN
    CREATE ROLE vowverse_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

GRANT vowverse_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO vowverse_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON tenants, tenant_members, sites TO vowverse_app;
GRANT SELECT, INSERT, DELETE ON site_versions TO vowverse_app;
GRANT SELECT, INSERT, UPDATE ON users, auth_otp_challenges, auth_sessions TO vowverse_app;
REVOKE DELETE ON users, auth_otp_challenges, auth_sessions FROM vowverse_app;

-- Snapshots are immutable: no UPDATE policy or privilege is granted.
REVOKE UPDATE ON site_versions FROM PUBLIC;
REVOKE UPDATE ON site_versions FROM vowverse_app;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;

ALTER TABLE tenant_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_members FORCE ROW LEVEL SECURITY;

ALTER TABLE sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE sites FORCE ROW LEVEL SECURITY;

ALTER TABLE site_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_versions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenants_isolation ON tenants;
CREATE POLICY tenants_isolation ON tenants
  USING (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tenants_member_lookup ON tenants;
CREATE POLICY tenants_member_lookup ON tenants
  FOR SELECT
  USING (
    id IN (
      SELECT tenant_id
      FROM tenant_members
      WHERE user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    )
  );

DROP POLICY IF EXISTS tenant_members_isolation ON tenant_members;
CREATE POLICY tenant_members_isolation ON tenant_members
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS tenant_members_self_lookup ON tenant_members;
CREATE POLICY tenant_members_self_lookup ON tenant_members
  FOR SELECT
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

DROP POLICY IF EXISTS sites_tenant_isolation ON sites;
CREATE POLICY sites_tenant_isolation ON sites
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS sites_public_published_read ON sites;
CREATE POLICY sites_public_published_read ON sites
  FOR SELECT
  USING (
    published_id IS NOT NULL
    AND slug = NULLIF(current_setting('app.public_slug', true), '')
  );

DROP POLICY IF EXISTS site_versions_tenant_isolation ON site_versions;
CREATE POLICY site_versions_tenant_isolation ON site_versions
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS site_versions_public_published_read ON site_versions;
CREATE POLICY site_versions_public_published_read ON site_versions
  FOR SELECT
  USING (
    kind = 'published'
    AND id IN (
      SELECT published_id
      FROM sites
      WHERE published_id IS NOT NULL
        AND slug = NULLIF(current_setting('app.public_slug', true), '')
    )
  );

DROP POLICY IF EXISTS site_versions_public_preview_read ON site_versions;
CREATE POLICY site_versions_public_preview_read ON site_versions
  FOR SELECT
  USING (
    kind = 'preview'
    AND id = NULLIF(current_setting('app.preview_version_id', true), '')::uuid
    AND (expires_at IS NULL OR expires_at > NOW())
  );

-- Auth tables: the app role only sees rows matching the auth GUCs set by
-- withAuthContext(). No DELETE privilege is granted.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

ALTER TABLE auth_otp_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_otp_challenges FORCE ROW LEVEL SECURITY;

ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_self ON users;
CREATE POLICY users_self ON users
  USING (
    id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR email = NULLIF(current_setting('app.auth_email', true), '')
  )
  WITH CHECK (
    id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR email = NULLIF(current_setting('app.auth_email', true), '')
  );

DROP POLICY IF EXISTS users_tenant_member_read ON users;
CREATE POLICY users_tenant_member_read ON users
  FOR SELECT
  USING (
    id IN (
      SELECT user_id
      FROM tenant_members
      WHERE tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

DROP POLICY IF EXISTS auth_otp_challenges_email ON auth_otp_challenges;
CREATE POLICY auth_otp_challenges_email ON auth_otp_challenges
  USING (email = NULLIF(current_setting('app.auth_email', true), ''))
  WITH CHECK (email = NULLIF(current_setting('app.auth_email', true), ''));

DROP POLICY IF EXISTS auth_sessions_access ON auth_sessions;
CREATE POLICY auth_sessions_access ON auth_sessions
  USING (
    token_hash = NULLIF(current_setting('app.auth_token_hash', true), '')
    OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

-- RSVPs: owners read their tenant's rows; guests may INSERT for a published site
-- addressed by app.public_slug, and SELECT/UPDATE only their own row when
-- presenting a matching app.rsvp_edit_token_hash. No DELETE granted.
GRANT SELECT, INSERT, UPDATE ON rsvps TO vowverse_app;
REVOKE DELETE ON rsvps FROM vowverse_app;
ALTER TABLE rsvps ENABLE ROW LEVEL SECURITY;
ALTER TABLE rsvps FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rsvps_tenant_isolation ON rsvps;
CREATE POLICY rsvps_tenant_isolation ON rsvps
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS rsvps_public_insert ON rsvps;
CREATE POLICY rsvps_public_insert ON rsvps
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM sites
      WHERE sites.id = rsvps.site_id
        AND sites.tenant_id = rsvps.tenant_id
        AND sites.published_id IS NOT NULL
        AND sites.slug = NULLIF(current_setting('app.public_slug', true), '')
    )
  );

DROP POLICY IF EXISTS rsvps_public_edit_read ON rsvps;
CREATE POLICY rsvps_public_edit_read ON rsvps
  FOR SELECT
  USING (
    edit_token_hash IS NOT NULL
    AND edit_token_hash = NULLIF(current_setting('app.rsvp_edit_token_hash', true), '')
    AND EXISTS (
      SELECT 1 FROM sites
      WHERE sites.id = rsvps.site_id
        AND sites.tenant_id = rsvps.tenant_id
        AND sites.published_id IS NOT NULL
        AND sites.slug = NULLIF(current_setting('app.public_slug', true), '')
    )
  );

DROP POLICY IF EXISTS rsvps_public_edit_update ON rsvps;
CREATE POLICY rsvps_public_edit_update ON rsvps
  FOR UPDATE
  USING (
    edit_token_hash IS NOT NULL
    AND edit_token_hash = NULLIF(current_setting('app.rsvp_edit_token_hash', true), '')
    AND EXISTS (
      SELECT 1 FROM sites
      WHERE sites.id = rsvps.site_id
        AND sites.tenant_id = rsvps.tenant_id
        AND sites.published_id IS NOT NULL
        AND sites.slug = NULLIF(current_setting('app.public_slug', true), '')
    )
  )
  WITH CHECK (
    edit_token_hash IS NOT NULL
    AND edit_token_hash = NULLIF(current_setting('app.rsvp_edit_token_hash', true), '')
    AND EXISTS (
      SELECT 1 FROM sites
      WHERE sites.id = rsvps.site_id
        AND sites.tenant_id = rsvps.tenant_id
        AND sites.published_id IS NOT NULL
        AND sites.slug = NULLIF(current_setting('app.public_slug', true), '')
    )
  );

-- P4 Photographer Galleries, Photos, Variants & Client Proofing Selections.
-- Tenant isolation enforced via FORCE ROW LEVEL SECURITY; public gallery access
-- scoped strictly to app.public_gallery_slug for published, unexpired galleries.
GRANT SELECT, INSERT, UPDATE, DELETE ON galleries, photos, photo_variants, photo_selections TO vowverse_app;

ALTER TABLE galleries ENABLE ROW LEVEL SECURITY;
ALTER TABLE galleries FORCE ROW LEVEL SECURITY;

ALTER TABLE photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE photos FORCE ROW LEVEL SECURITY;

ALTER TABLE photo_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE photo_variants FORCE ROW LEVEL SECURITY;

ALTER TABLE photo_selections ENABLE ROW LEVEL SECURITY;
ALTER TABLE photo_selections FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS galleries_tenant_isolation ON galleries;
CREATE POLICY galleries_tenant_isolation ON galleries
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS galleries_public_read ON galleries;
CREATE POLICY galleries_public_read ON galleries
  FOR SELECT
  USING (
    status = 'published'
    AND (expires_at IS NULL OR expires_at > NOW())
    AND slug = NULLIF(current_setting('app.public_gallery_slug', true), '')
  );

DROP POLICY IF EXISTS photos_tenant_isolation ON photos;
CREATE POLICY photos_tenant_isolation ON photos
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS photos_public_ready_read ON photos;
CREATE POLICY photos_public_ready_read ON photos
  FOR SELECT
  USING (
    status = 'ready'
    AND EXISTS (
      SELECT 1 FROM galleries
      WHERE galleries.id = photos.gallery_id
        AND galleries.tenant_id = photos.tenant_id
        AND galleries.status = 'published'
        AND (galleries.expires_at IS NULL OR galleries.expires_at > NOW())
        AND galleries.slug = NULLIF(current_setting('app.public_gallery_slug', true), '')
    )
  );

DROP POLICY IF EXISTS photo_variants_tenant_isolation ON photo_variants;
CREATE POLICY photo_variants_tenant_isolation ON photo_variants
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS photo_variants_public_read ON photo_variants;
CREATE POLICY photo_variants_public_read ON photo_variants
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM photos
      JOIN galleries ON galleries.id = photos.gallery_id
      WHERE photos.id = photo_variants.photo_id
        AND photos.tenant_id = photo_variants.tenant_id
        AND photos.status = 'ready'
        AND galleries.status = 'published'
        AND (galleries.expires_at IS NULL OR galleries.expires_at > NOW())
        AND galleries.slug = NULLIF(current_setting('app.public_gallery_slug', true), '')
    )
  );

DROP POLICY IF EXISTS photo_selections_tenant_isolation ON photo_selections;
CREATE POLICY photo_selections_tenant_isolation ON photo_selections
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS photo_selections_public_upsert ON photo_selections;
CREATE POLICY photo_selections_public_upsert ON photo_selections
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM galleries
      JOIN photos ON photos.gallery_id = galleries.id
      WHERE galleries.id = photo_selections.gallery_id
        AND galleries.tenant_id = photo_selections.tenant_id
        AND photos.id = photo_selections.photo_id
        AND photos.status = 'ready'
        AND galleries.status = 'published'
        AND (galleries.expires_at IS NULL OR galleries.expires_at > NOW())
        AND galleries.slug = NULLIF(current_setting('app.public_gallery_slug', true), '')
    )
  );

DROP POLICY IF EXISTS photo_selections_public_update ON photo_selections;
CREATE POLICY photo_selections_public_update ON photo_selections
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM galleries
      WHERE galleries.id = photo_selections.gallery_id
        AND galleries.tenant_id = photo_selections.tenant_id
        AND galleries.status = 'published'
        AND (galleries.expires_at IS NULL OR galleries.expires_at > NOW())
        AND galleries.slug = NULLIF(current_setting('app.public_gallery_slug', true), '')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM galleries
      WHERE galleries.id = photo_selections.gallery_id
        AND galleries.tenant_id = photo_selections.tenant_id
        AND galleries.status = 'published'
        AND (galleries.expires_at IS NULL OR galleries.expires_at > NOW())
        AND galleries.slug = NULLIF(current_setting('app.public_gallery_slug', true), '')
    )
  );

-- P4 Google Drive Import Jobs & Items.
-- Strictly tenant-isolated via FORCE ROW LEVEL SECURITY; no public read/write policies.
-- Drive OAuth access tokens are never persisted in Postgres.
GRANT SELECT, INSERT, UPDATE, DELETE ON import_jobs, import_items TO vowverse_app;

ALTER TABLE import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_jobs FORCE ROW LEVEL SECURITY;

ALTER TABLE import_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_items FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS import_jobs_tenant_isolation ON import_jobs;
CREATE POLICY import_jobs_tenant_isolation ON import_jobs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS import_items_tenant_isolation ON import_items;
CREATE POLICY import_items_tenant_isolation ON import_items
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);


