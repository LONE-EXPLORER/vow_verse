import test from "node:test";
import assert from "node:assert/strict";
import type { RsvpRecord } from "@vowverse/contracts";
import {
  canManageTeam,
  canMutateSite,
  filterRsvps,
  isProtectedLastOwner,
  isValidSlug,
  slugifyNames,
  summarizeRsvps,
  validateWizardStep,
} from "./studio-helpers";

test("slugifyNames and isValidSlug sanitize and enforce slug bounds", () => {
  assert.equal(slugifyNames("Ananya", "Rohan"), "ananya-weds-rohan");
  assert.equal(slugifyNames("  Diya! ", "Aarav 2027"), "diya-weds-aarav-2027");
  assert.equal(isValidSlug("ananya-weds-rohan"), true);
  assert.equal(isValidSlug("ab"), false);
  assert.equal(isValidSlug("-leading"), false);
  assert.equal(isValidSlug("Bad_Slug"), false);
});

test("validateWizardStep blocks incomplete step 1 and step 2 inputs", () => {
  assert.ok(
    validateWizardStep(1, {
      slug: "ananya-weds-rohan",
      brideFirst: "",
      groomFirst: "Rohan",
      events: [],
    }),
  );
  assert.ok(
    validateWizardStep(1, {
      slug: "no",
      brideFirst: "Ananya",
      groomFirst: "Rohan",
      events: [],
    }),
  );
  assert.equal(
    validateWizardStep(1, {
      slug: "ananya-weds-rohan",
      brideFirst: "Ananya",
      groomFirst: "Rohan",
      events: [],
    }),
    null,
  );

  assert.ok(
    validateWizardStep(2, {
      slug: "ananya-weds-rohan",
      brideFirst: "Ananya",
      groomFirst: "Rohan",
      events: [{ name: "Wedding", startsAt: "2027-02-14T19:00", venue: "" }],
    }),
  );
  assert.ok(
    validateWizardStep(2, {
      slug: "ananya-weds-rohan",
      brideFirst: "Ananya",
      groomFirst: "Rohan",
      events: [
        {
          name: "Wedding",
          startsAt: "2027-02-14T19:00",
          venue: "Udaipur",
          mapUrl: "javascript:alert(1)",
        },
      ],
    }),
  );
  assert.equal(
    validateWizardStep(2, {
      slug: "ananya-weds-rohan",
      brideFirst: "Ananya",
      groomFirst: "Rohan",
      events: [
        {
          name: "Wedding",
          startsAt: "2027-02-14T19:00",
          venue: "The Leela Palace",
          mapUrl: "https://maps.google.com/?q=Udaipur",
        },
      ],
    }),
    null,
  );
});

test("summarizeRsvps and filterRsvps compute totals and filter accurately", () => {
  const rows: RsvpRecord[] = [
    {
      id: "1",
      siteId: "s1",
      name: "Meera Kapoor",
      email: "meera@example.com",
      phone: null,
      attending: true,
      guestCount: 3,
      message: "So excited!",
      createdAt: "2026-11-24T10:00:00Z",
      updatedAt: "2026-11-24T10:00:00Z",
    },
    {
      id: "2",
      siteId: "s1",
      name: "Kabir Singh",
      email: "kabir@example.com",
      phone: null,
      attending: false,
      guestCount: 0,
      message: "Wishing you both the best",
      createdAt: "2026-11-24T11:00:00Z",
      updatedAt: "2026-11-24T11:00:00Z",
    },
    {
      id: "3",
      siteId: "s1",
      name: "Priya Nair",
      email: null,
      phone: null,
      attending: true,
      guestCount: 2,
      message: null,
      createdAt: "2026-11-24T12:00:00Z",
      updatedAt: "2026-11-24T12:00:00Z",
    },
  ];

  assert.deepEqual(summarizeRsvps(rows), {
    total: 3,
    attendingCount: 2,
    declinedCount: 1,
    totalGuests: 5,
  });

  assert.equal(filterRsvps(rows, "attending", "").length, 2);
  assert.equal(filterRsvps(rows, "declined", "").length, 1);
  assert.deepEqual(
    filterRsvps(rows, "all", "kapoor").map((r) => r.id),
    ["1"],
  );
  assert.deepEqual(
    filterRsvps(rows, "all", "wishing").map((r) => r.id),
    ["2"],
  );
});

test("RBAC helpers and last-owner protection enforce P3 team rules", () => {
  assert.equal(canMutateSite("owner"), true);
  assert.equal(canMutateSite("cohost"), true);
  assert.equal(canMutateSite("viewer"), false);

  assert.equal(canManageTeam("owner"), true);
  assert.equal(canManageTeam("cohost"), false);
  assert.equal(canManageTeam("viewer"), false);

  const singleOwner = [
    { userId: "u1", role: "owner" as const },
    { userId: "u2", role: "cohost" as const },
  ];
  assert.equal(isProtectedLastOwner(singleOwner, "u1"), true);
  assert.equal(isProtectedLastOwner(singleOwner, "u2"), false);

  const twoOwners = [
    { userId: "u1", role: "owner" as const },
    { userId: "u2", role: "owner" as const },
  ];
  assert.equal(isProtectedLastOwner(twoOwners, "u1"), false);
});
