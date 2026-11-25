import { Prisma, PrismaClient } from "@prisma/client";

export const SNAPSHOT_KINDS = ["preview", "published"] as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/;
const GALLERY_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{4,62}[a-z0-9])$/;

const globalForPrisma = globalThis as unknown as {
  __vowversePrisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.__vowversePrisma ??
  (globalForPrisma.__vowversePrisma = new PrismaClient());

/**
 * Execute database work inside a transaction scoped to a single tenant.
 * Drops to the non-superuser `vowverse_app` role and sets `app.tenant_id`
 * so Postgres Row-Level Security isolates every query in the transaction.
 */
export async function withTenant<T>(
  tenantId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!UUID_RE.test(tenantId)) {
    throw new Error(`Invalid tenantId UUID: ${tenantId}`);
  }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE vowverse_app");
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return fn(tx);
  });
}

/**
 * Execute a login/session-scoped lookup for a verified user's memberships.
 * Runs under `vowverse_app` with `app.user_id` set for read-only membership discovery.
 */
export async function withAuthUser<T>(
  userId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!UUID_RE.test(userId)) {
    throw new Error(`Invalid userId UUID: ${userId}`);
  }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE vowverse_app");
    await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
    return fn(tx);
  });
}

/**
 * Execute a read-only public lookup for a published invitation by slug.
 * Runs under `vowverse_app` with `app.public_slug` so RLS only exposes the
 * published snapshot matching that exact slug — never drafts or other tenants.
 */
export async function withPublicSlug<T>(
  slug: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!SLUG_RE.test(slug)) {
    throw new Error(`Invalid public slug: ${slug}`);
  }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE vowverse_app");
    await tx.$executeRaw`SELECT set_config('app.public_slug', ${slug}, true)`;
    return fn(tx);
  });
}

/**
 * Execute a read-only lookup for a single frozen preview snapshot by version ID.
 * Runs under `vowverse_app` with `app.preview_version_id` so RLS only exposes
 * that exact unexpired `preview` version — never drafts, other versions, or other tenants.
 */
export async function withPreviewVersion<T>(
  versionId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!UUID_RE.test(versionId)) {
    throw new Error(`Invalid preview versionId UUID: ${versionId}`);
  }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE vowverse_app");
    await tx.$executeRaw`SELECT set_config('app.preview_version_id', ${versionId}, true)`;
    return fn(tx);
  });
}

const TOKEN_HASH_RE = /^[0-9a-f]{64}$/;

/**
 * Execute a token-authenticated public RSVP read/update under RLS.
 * Runs under `vowverse_app` with `app.public_slug` and `app.rsvp_edit_token_hash`
 * so RLS only exposes/updates the single RSVP matching that exact edit token hash
 * on that published site.
 */
export async function withPublicRsvpEdit<T>(
  slug: string,
  editTokenHash: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!SLUG_RE.test(slug)) {
    throw new Error(`Invalid public slug: ${slug}`);
  }
  if (!TOKEN_HASH_RE.test(editTokenHash)) {
    throw new Error("Invalid RSVP edit token hash");
  }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE vowverse_app");
    await tx.$executeRaw`SELECT
      set_config('app.public_slug', ${slug}, true),
      set_config('app.rsvp_edit_token_hash', ${editTokenHash}, true)`;
    return fn(tx);
  });
}

export interface AuthContext {
  email?: string;
  tokenHash?: string;
  userId?: string;
  tenantId?: string;
}

/**
 * Execute auth-table work (users, OTP challenges, sessions) under RLS.
 * Each GUC narrows what the `vowverse_app` role can see:
 *  - app.auth_email      → OTP challenges / user row for that email
 *  - app.auth_token_hash → the session row with that token hash
 *  - app.user_id         → that user's row, sessions and memberships
 *  - app.tenant_id       → that tenant's rows
 */
export async function withAuthContext<T>(
  ctx: AuthContext,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const email = ctx.email?.trim().toLowerCase() ?? "";
  if (ctx.email !== undefined && (email.length < 3 || !email.includes("@"))) {
    throw new Error("Invalid auth email");
  }
  if (ctx.tokenHash !== undefined && !TOKEN_HASH_RE.test(ctx.tokenHash)) {
    throw new Error("Invalid session token hash");
  }
  if (ctx.userId !== undefined && !UUID_RE.test(ctx.userId)) {
    throw new Error(`Invalid userId UUID: ${ctx.userId}`);
  }
  if (ctx.tenantId !== undefined && !UUID_RE.test(ctx.tenantId)) {
    throw new Error(`Invalid tenantId UUID: ${ctx.tenantId}`);
  }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE vowverse_app");
    await tx.$executeRaw`SELECT
      set_config('app.auth_email', ${email}, true),
      set_config('app.auth_token_hash', ${ctx.tokenHash ?? ""}, true),
      set_config('app.user_id', ${ctx.userId ?? ""}, true),
      set_config('app.tenant_id', ${ctx.tenantId ?? ""}, true)`;
    return fn(tx);
  });
}

/**
 * Execute a public gallery lookup or client proofing upsert under RLS.
 * Runs under `vowverse_app` with `app.public_gallery_slug` so RLS only exposes
 * that exact published, unexpired gallery and its ready photos.
 */
export async function withPublicGallerySlug<T>(
  slug: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!GALLERY_SLUG_RE.test(slug)) {
    throw new Error(`Invalid public gallery slug: ${slug}`);
  }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE vowverse_app");
    await tx.$executeRaw`SELECT set_config('app.public_gallery_slug', ${slug}, true)`;
    return fn(tx);
  });
}

export { Prisma, PrismaClient };
export type {
  AuthOtpChallenge,
  AuthSession,
  Gallery,
  GalleryStatus,
  ImportItem,
  ImportItemStatus,
  ImportJob,
  ImportJobStatus,
  Photo,
  PhotoSelection,
  PhotoStatus,
  PhotoVariant,
  PhotoVariantKind,
  Rsvp,
  Site,
  SiteVersion,
  SnapshotKind,
  Tenant,
  TenantMember,
  TenantRole,
  User,
} from "@prisma/client";
