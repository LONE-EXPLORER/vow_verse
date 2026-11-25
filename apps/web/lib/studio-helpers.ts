import type {
  RsvpRecord,
  TenantMemberSummary,
  TenantRole,
} from "@vowverse/contracts";

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])?$/;

export function slugifyNames(bride: string, groom: string): string {
  return `${bride}-weds-${groom}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

export function isValidSlug(slug: string): boolean {
  return SLUG_RE.test(slug.trim());
}

export interface WizardEventInput {
  name: string;
  startsAt: string;
  venue: string;
  mapUrl?: string;
}

export interface WizardStepInput {
  slug: string;
  brideFirst: string;
  groomFirst: string;
  events: WizardEventInput[];
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Validates onboarding wizard steps before letting the user advance.
 * Returns a plain-language error string, or null when valid.
 */
export function validateWizardStep(
  step: number,
  input: WizardStepInput,
): string | null {
  if (step === 1) {
    if (!input.brideFirst.trim()) {
      return "Please enter the bride's first name before continuing.";
    }
    if (!input.groomFirst.trim()) {
      return "Please enter the groom's first name before continuing.";
    }
    if (!isValidSlug(input.slug)) {
      return "Please choose a valid public link slug (3–50 lowercase letters, numbers, or hyphens).";
    }
    return null;
  }

  if (step === 2) {
    if (input.events.length === 0) {
      return "Add at least one celebration event before continuing.";
    }
    for (let i = 0; i < input.events.length; i++) {
      const ev = input.events[i]!;
      if (!ev.name.trim()) {
        return `Event ${i + 1} needs a name (for example, Wedding or Sangeet).`;
      }
      if (!ev.startsAt.trim()) {
        return `Event ${i + 1} needs a date and time.`;
      }
      if (!ev.venue.trim()) {
        return `Event ${i + 1} needs a venue location.`;
      }
      if (ev.mapUrl?.trim() && !isSafeHttpUrl(ev.mapUrl.trim())) {
        return `Event ${i + 1} map URL must start with https:// or http://.`;
      }
    }
    return null;
  }

  return null;
}

export interface RsvpSummary {
  total: number;
  attendingCount: number;
  declinedCount: number;
  totalGuests: number;
}

export function summarizeRsvps(rsvps: readonly RsvpRecord[]): RsvpSummary {
  let attendingCount = 0;
  let declinedCount = 0;
  let totalGuests = 0;

  for (const r of rsvps) {
    if (r.attending) {
      attendingCount += 1;
      totalGuests += Math.max(0, r.guestCount);
    } else {
      declinedCount += 1;
    }
  }

  return {
    total: rsvps.length,
    attendingCount,
    declinedCount,
    totalGuests,
  };
}

export type RsvpFilter = "all" | "attending" | "declined";

export function filterRsvps(
  rsvps: readonly RsvpRecord[],
  filter: RsvpFilter,
  query: string,
): RsvpRecord[] {
  const q = query.trim().toLowerCase();
  return rsvps.filter((r) => {
    if (filter === "attending" && !r.attending) return false;
    if (filter === "declined" && r.attending) return false;
    if (!q) return true;
    const haystack = [r.name, r.email ?? "", r.message ?? ""]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function canMutateSite(role: TenantRole | undefined): boolean {
  return role === "owner" || role === "cohost";
}

export function canManageTeam(role: TenantRole | undefined): boolean {
  return role === "owner";
}

/** True when removing or demoting `userId` would leave the tenant with zero owners. */
export function isProtectedLastOwner(
  members: readonly Pick<TenantMemberSummary, "userId" | "role">[],
  userId: string,
): boolean {
  const owners = members.filter((m) => m.role === "owner");
  return owners.length === 1 && owners[0]?.userId === userId;
}
