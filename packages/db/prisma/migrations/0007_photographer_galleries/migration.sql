-- CreateEnum
CREATE TYPE "GalleryStatus" AS ENUM ('draft', 'published', 'archived');

-- CreateEnum
CREATE TYPE "PhotoStatus" AS ENUM ('pending', 'uploaded', 'processing', 'ready', 'failed');

-- CreateEnum
CREATE TYPE "PhotoVariantKind" AS ENUM ('thumb', 'web', 'watermarked');

-- CreateTable
CREATE TABLE "galleries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "password_hash" TEXT,
    "status" "GalleryStatus" NOT NULL DEFAULT 'published',
    "watermark_text" TEXT,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "galleries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "photos" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "gallery_id" UUID NOT NULL,
    "filename" TEXT NOT NULL,
    "original_key" TEXT NOT NULL,
    "status" "PhotoStatus" NOT NULL DEFAULT 'pending',
    "failure_reason" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "size" INTEGER NOT NULL,
    "mime" TEXT NOT NULL,
    "checksum" TEXT,
    "taken_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "photo_variants" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "photo_id" UUID NOT NULL,
    "kind" "PhotoVariantKind" NOT NULL,
    "key" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "size" INTEGER NOT NULL,
    "mime" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "photo_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "photo_selections" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "gallery_id" UUID NOT NULL,
    "photo_id" UUID NOT NULL,
    "client_identity" TEXT NOT NULL,
    "client_name" TEXT,
    "note" TEXT,
    "submitted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "photo_selections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "galleries_slug_key" ON "galleries"("slug");
CREATE INDEX "galleries_tenant_id_idx" ON "galleries"("tenant_id");
CREATE INDEX "galleries_site_id_created_at_idx" ON "galleries"("site_id", "created_at");

CREATE INDEX "photos_tenant_id_idx" ON "photos"("tenant_id");
CREATE INDEX "photos_gallery_id_status_created_at_idx" ON "photos"("gallery_id", "status", "created_at");

CREATE UNIQUE INDEX "photo_variants_photo_id_kind_key" ON "photo_variants"("photo_id", "kind");
CREATE INDEX "photo_variants_tenant_id_idx" ON "photo_variants"("tenant_id");

CREATE UNIQUE INDEX "photo_selections_unique_client_photo" ON "photo_selections"("gallery_id", "photo_id", "client_identity");
CREATE INDEX "photo_selections_tenant_id_idx" ON "photo_selections"("tenant_id");
CREATE INDEX "photo_selections_gallery_id_created_at_idx" ON "photo_selections"("gallery_id", "created_at");

-- AddForeignKey
ALTER TABLE "galleries" ADD CONSTRAINT "galleries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "galleries" ADD CONSTRAINT "galleries_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "galleries" ADD CONSTRAINT "galleries_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "photos" ADD CONSTRAINT "photos_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "photos" ADD CONSTRAINT "photos_gallery_id_fkey" FOREIGN KEY ("gallery_id") REFERENCES "galleries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "photo_variants" ADD CONSTRAINT "photo_variants_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "photo_variants" ADD CONSTRAINT "photo_variants_photo_id_fkey" FOREIGN KEY ("photo_id") REFERENCES "photos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "photo_selections" ADD CONSTRAINT "photo_selections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "photo_selections" ADD CONSTRAINT "photo_selections_gallery_id_fkey" FOREIGN KEY ("gallery_id") REFERENCES "galleries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "photo_selections" ADD CONSTRAINT "photo_selections_photo_id_fkey" FOREIGN KEY ("photo_id") REFERENCES "photos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
