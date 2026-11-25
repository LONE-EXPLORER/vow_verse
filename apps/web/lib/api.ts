import type {
  AllowedPhotoMime,
  AuthUserSummary,
  CreateGalleryInput,
  CreatePreviewResponse,
  GallerySummary,
  PhotoRecord,
  PhotoSelectionRecord,
  PreviewSiteResponse,
  PublicGalleryResponse,
  RequestUploadResponse,
  RsvpRecord,
  RsvpSubmitResponse,
  SiteDocument,
  SiteSummary,
  SubmitSelectionsInput,
  TenantMemberSummary,
  TenantRole,
  UpdateGalleryInput,
} from "@vowverse/contracts";

const BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: any,
  ) {
    super(body?.error ?? `http_${status}`);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "content-type": "application/json",
      "x-requested-with": "vowverse-web",
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { error: "bad_response" };
  }
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

const json = (method: string, data?: unknown): RequestInit => ({
  method,
  body: data === undefined ? undefined : JSON.stringify(data),
});

export type SiteRow = SiteSummary;
export type RsvpRow = RsvpRecord;
export type MemberRow = TenantMemberSummary;

export const api = {
  baseUrl: BASE,
  me: () => call<{ user: AuthUserSummary }>("/v1/auth/me"),
  requestOtp: (email: string) =>
    call<{ ok: boolean; expiresInSeconds: number }>(
      "/v1/auth/otp/request",
      json("POST", { email }),
    ),
  verifyOtp: (email: string, code: string, name?: string) =>
    call<{ user: AuthUserSummary }>(
      "/v1/auth/otp/verify",
      json("POST", { email, code, name: name || undefined }),
    ),
  logout: () => call<{ ok: boolean }>("/v1/auth/logout", json("POST")),
  listSites: () => call<{ sites: SiteRow[] }>("/v1/sites"),
  getSite: (id: string) => call<{ site: SiteRow }>(`/v1/sites/${id}`),
  createSite: (document: SiteDocument | unknown) =>
    call<{ site: SiteRow }>("/v1/sites", json("POST", { document })),
  updateSite: (id: string, document: SiteDocument | unknown) =>
    call<{ site: SiteRow }>(`/v1/sites/${id}`, json("PUT", { document })),
  deleteSite: (id: string) => call<void>(`/v1/sites/${id}`, json("DELETE")),
  publishSite: (id: string) =>
    call<{ site: SiteRow; versionId: string }>(
      `/v1/sites/${id}/publish`,
      json("POST"),
    ),
  createPreview: (id: string, ttlSeconds?: number) =>
    call<CreatePreviewResponse>(
      `/v1/sites/${id}/preview`,
      json("POST", ttlSeconds ? { ttlSeconds } : {}),
    ),
  listRsvps: (id: string) =>
    call<{ rsvps: RsvpRow[] }>(`/v1/sites/${id}/rsvps`),
  csvUrl: (id: string) => `${BASE}/v1/sites/${id}/rsvps.csv`,
  submitRsvp: (slug: string, data: unknown) =>
    call<RsvpSubmitResponse>(
      `/v1/public/sites/${encodeURIComponent(slug)}/rsvps`,
      json("POST", data),
    ),
  getRsvpByEditToken: (slug: string, editToken: string) =>
    call<{ rsvp: RsvpRow }>(
      `/v1/public/sites/${encodeURIComponent(slug)}/rsvps/edit`,
      {
        method: "GET",
        headers: {
          "x-rsvp-edit-token": editToken,
        },
      },
    ),
  updateRsvp: (slug: string, editToken: string, data: unknown) =>
    call<RsvpSubmitResponse>(
      `/v1/public/sites/${encodeURIComponent(slug)}/rsvps/edit`,
      {
        ...json("PUT", data),
        headers: {
          "x-rsvp-edit-token": editToken,
        },
      },
    ),
  listMembers: () => call<{ members: MemberRow[] }>("/v1/members"),
  inviteMember: (input: {
    email: string;
    role: TenantRole | "editor";
    name?: string;
  }) =>
    call<{ member: MemberRow }>(
      "/v1/members/invite",
      json("POST", {
        email: input.email,
        role: input.role,
        name: input.name || undefined,
      }),
    ),
  updateMemberRole: (userId: string, role: TenantRole | "editor") =>
    call<{ member: MemberRow }>(
      `/v1/members/${userId}`,
      json("PATCH", { role }),
    ),
  removeMember: (userId: string) =>
    call<void>(`/v1/members/${userId}`, json("DELETE")),

  // P4 Photographer Galleries, Uploads & Proofing
  listGalleries: (siteId: string) =>
    call<{ galleries: GallerySummary[] }>(`/v1/sites/${siteId}/galleries`),
  createGallery: (siteId: string, input: Partial<CreateGalleryInput> & { title: string }) =>
    call<{ gallery: GallerySummary }>(
      `/v1/sites/${siteId}/galleries`,
      json("POST", input),
    ),
  updateGallery: (galleryId: string, input: UpdateGalleryInput) =>
    call<{ gallery: GallerySummary }>(
      `/v1/galleries/${galleryId}`,
      json("PATCH", input),
    ),
  deleteGallery: (galleryId: string) =>
    call<void>(`/v1/galleries/${galleryId}`, json("DELETE")),
  listGalleryPhotos: (
    galleryId: string,
    opts?: { limit?: number; cursor?: string },
  ) => {
    const qs = new URLSearchParams();
    if (opts?.limit) qs.set("limit", String(opts.limit));
    if (opts?.cursor) qs.set("cursor", opts.cursor);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return call<{ photos: PhotoRecord[]; nextCursor: string | null; total: number }>(
      `/v1/galleries/${galleryId}/photos${suffix}`,
    );
  },
  requestPhotoUpload: (
    galleryId: string,
    input: { filename: string; size: number; mime: AllowedPhotoMime },
  ) =>
    call<RequestUploadResponse>(
      `/v1/galleries/${galleryId}/uploads`,
      json("POST", input),
    ),
  completePhotoUpload: (photoId: string) =>
    call<{ photo: PhotoRecord }>(
      `/v1/uploads/${photoId}/complete`,
      json("POST", {}),
    ),
  cleanupPendingUploads: (galleryId: string, olderThanMinutes = 120) =>
    call<{ removedCount: number }>(
      `/v1/galleries/${galleryId}/cleanup-pending`,
      json("POST", { olderThanMinutes }),
    ),
  listGallerySelections: (galleryId: string) =>
    call<{ selections: PhotoSelectionRecord[] }>(
      `/v1/galleries/${galleryId}/selections`,
    ),
  gallerySelectionsCsvUrl: (galleryId: string) =>
    `${BASE}/v1/galleries/${galleryId}/selections.csv`,
  getPublicGallery: (
    slug: string,
    opts?: { token?: string; cursor?: string; limit?: number },
  ) => {
    const qs = new URLSearchParams();
    if (opts?.limit) qs.set("limit", String(opts.limit));
    if (opts?.cursor) qs.set("cursor", opts.cursor);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return call<PublicGalleryResponse>(
      `/v1/public/galleries/${encodeURIComponent(slug)}${suffix}`,
      opts?.token ? { headers: { "x-gallery-token": opts.token } } : {},
    );
  },
  unlockPublicGallery: (slug: string, password: string) =>
    call<{ token: string; expiresAt: string }>(
      `/v1/public/galleries/${encodeURIComponent(slug)}/unlock`,
      json("POST", { password }),
    ),
  submitPublicSelections: (
    slug: string,
    input: SubmitSelectionsInput,
    token?: string,
  ) =>
    call<{ selections: PhotoSelectionRecord[]; count: number }>(
      `/v1/public/galleries/${encodeURIComponent(slug)}/selections`,
      {
        ...json("POST", input),
        ...(token ? { headers: { "x-gallery-token": token } } : {}),
      },
    ),
};

export async function fetchPublicSite(slug: string): Promise<SiteDocument | null> {
  try {
    const res = await fetch(`${BASE}/v1/public/sites/${encodeURIComponent(slug)}`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = await res.json();
    return body.document ?? null;
  } catch {
    return null;
  }
}

export async function fetchPreviewSite(
  slug: string,
  token: string,
): Promise<PreviewSiteResponse | null> {
  try {
    const res = await fetch(
      `${BASE}/v1/public/sites/${encodeURIComponent(slug)}/preview`,
      {
        cache: "no-store",
        headers: {
          "x-preview-token": token,
        },
      },
    );
    if (!res.ok) return null;
    return (await res.json()) as PreviewSiteResponse;
  } catch {
    return null;
  }
}
