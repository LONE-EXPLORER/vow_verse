import { SiteDocument } from "@vowverse/contracts";
import { prisma, withTenant } from "../src/index.ts";

const DEMO_USER_ID = "00000000-0000-4000-8000-000000000001";
const DEMO_TENANT_ID = "00000000-0000-4000-8000-000000000002";
const DEMO_SITE_ID = "00000000-0000-4000-8000-000000000003";
const DEMO_VERSION_ID = "00000000-0000-4000-8000-000000000004";

const demoDocument = SiteDocument.parse({
  schemaVersion: 1,
  slug: "demo",
  theme: "traditional-indian",
  locale: "en",
  bride: { firstName: "Ananya", parents: "D/o Mr. & Mrs. Sharma" },
  groom: { firstName: "Rohan", parents: "S/o Mr. & Mrs. Verma" },
  hashtag: "#AnRoForever",
  events: [
    {
      id: "sangeet",
      name: "Sangeet",
      startsAt: "2027-02-12T19:00:00+05:30",
      venue: "The Leela Palace, Udaipur",
    },
    {
      id: "haldi",
      name: "Haldi",
      startsAt: "2027-02-13T10:00:00+05:30",
      venue: "Poolside Lawns, The Leela Palace",
      dressCode: "Yellow",
    },
    {
      id: "wedding",
      name: "Wedding",
      startsAt: "2027-02-13T19:30:00+05:30",
      venue: "Lakeview Mandap, The Leela Palace",
    },
  ],
  sections: [
    { kind: "opening" },
    {
      kind: "couple",
      story: "Two families, one story — we'd love for you to be part of it.",
    },
    { kind: "events" },
  ],
});

async function main() {
  const user = await prisma.user.upsert({
    where: { email: "demo@vowverse.app" },
    update: { name: "Ananya & Rohan" },
    create: {
      id: DEMO_USER_ID,
      email: "demo@vowverse.app",
      name: "Ananya & Rohan",
    },
  });

  await withTenant(DEMO_TENANT_ID, async (tx) => {
    await tx.tenant.upsert({
      where: { id: DEMO_TENANT_ID },
      update: {
        slug: "demo",
        name: "Ananya & Rohan",
        timezone: "Asia/Kolkata",
        locale: "en",
      },
      create: {
        id: DEMO_TENANT_ID,
        slug: "demo",
        name: "Ananya & Rohan",
        timezone: "Asia/Kolkata",
        locale: "en",
      },
    });

    await tx.tenantMember.upsert({
      where: {
        tenantId_userId: {
          tenantId: DEMO_TENANT_ID,
          userId: user.id,
        },
      },
      update: { role: "owner" },
      create: {
        tenantId: DEMO_TENANT_ID,
        userId: user.id,
        role: "owner",
      },
    });

    await tx.site.upsert({
      where: { id: DEMO_SITE_ID },
      update: {
        slug: demoDocument.slug,
        draft: demoDocument,
      },
      create: {
        id: DEMO_SITE_ID,
        tenantId: DEMO_TENANT_ID,
        ownerId: user.id,
        slug: demoDocument.slug,
        draft: demoDocument,
      },
    });

    const existingVersion = await tx.siteVersion.findUnique({
      where: { id: DEMO_VERSION_ID },
    });

    if (!existingVersion) {
      await tx.siteVersion.create({
        data: {
          id: DEMO_VERSION_ID,
          tenantId: DEMO_TENANT_ID,
          siteId: DEMO_SITE_ID,
          kind: "published",
          document: demoDocument,
          createdBy: user.id,
        },
      });
    }

    await tx.site.update({
      where: { id: DEMO_SITE_ID },
      data: { publishedId: DEMO_VERSION_ID },
    });
  });

  console.log(`Seeded demo tenant (${DEMO_TENANT_ID}) and site /${demoDocument.slug}`);
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
