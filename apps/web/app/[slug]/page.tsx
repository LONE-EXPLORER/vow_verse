import Link from "next/link";
import { notFound } from "next/navigation";
import { SCENE_LIST } from "@vowverse/scenes";
import {
  TEMPLATE_LIST,
  getTemplate,
  parseSiteDocument,
} from "@vowverse/template-engine";
import { THEME_LIST } from "@vowverse/themes";
import { InvitationView } from "../../components/InvitationView";
import { RsvpForm } from "../../components/RsvpForm";
import { fetchPreviewSite, fetchPublicSite } from "../../lib/api";
import { getSiteBySlug } from "../../lib/demo-site";

export const dynamic = "force-dynamic";

type SearchParams = {
  preview?: string;
  template?: string;
  theme?: string;
  scene?: string;
};

export default async function InvitationPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { slug } = await params;
  const query = await searchParams;

  let raw: unknown | null = null;
  let previewExpiresAt: string | undefined;
  let isPreview = false;

  if (query.preview) {
    const previewRes = await fetchPreviewSite(slug, query.preview);
    if (!previewRes) notFound();
    raw = previewRes.document;
    previewExpiresAt = previewRes.expiresAt;
    isPreview = true;
  } else {
    raw =
      (await fetchPublicSite(slug)) ??
      getSiteBySlug(slug, {
        template: query.template,
        theme: query.theme,
        scene: query.scene,
      });
  }

  if (raw === null) notFound();

  const result = parseSiteDocument(raw);
  if (!result.ok || result.doc.slug !== slug) notFound();
  const doc = result.doc;
  const activeScene = doc.scene ?? getTemplate(doc.template).defaultScene;

  const showRsvp = slug !== "demo" && !isPreview;

  return (
    <>
      {slug === "demo" && !isPreview && (
        <nav className="demo-bar" aria-label="Demo design switcher">
          <div className="demo-bar-inner">
            <Link href="/" className="demo-brand">
              Vowverse
            </Link>
            <div className="demo-groups">
              <div className="demo-group" role="group" aria-label="Templates">
                <span className="demo-label">Template</span>
                {TEMPLATE_LIST.map((tpl) => {
                  const active = doc.template === tpl.id;
                  return (
                    <Link
                      key={tpl.id}
                      href={`/demo?template=${tpl.id}&theme=${doc.theme}&scene=${tpl.defaultScene}`}
                      className={active ? "demo-link active" : "demo-link"}
                      aria-current={active ? "page" : undefined}
                    >
                      {tpl.name}
                    </Link>
                  );
                })}
              </div>
              <div className="demo-group" role="group" aria-label="Themes">
                <span className="demo-label">Theme</span>
                {THEME_LIST.map((th) => {
                  const active = doc.theme === th.id;
                  return (
                    <Link
                      key={th.id}
                      href={`/demo?template=${doc.template}&theme=${th.id}&scene=${activeScene}`}
                      className={active ? "demo-link active" : "demo-link"}
                      aria-current={active ? "page" : undefined}
                    >
                      {th.name}
                    </Link>
                  );
                })}
              </div>
              <div className="demo-group" role="group" aria-label="3D Scenes">
                <span className="demo-label">3D Scene</span>
                {SCENE_LIST.map((sc) => {
                  const active = activeScene === sc.id;
                  return (
                    <Link
                      key={sc.id}
                      href={`/demo?template=${doc.template}&theme=${doc.theme}&scene=${sc.id}`}
                      className={active ? "demo-link active" : "demo-link"}
                      aria-current={active ? "page" : undefined}
                    >
                      {sc.name}
                    </Link>
                  );
                })}
              </div>
            </div>
            <Link href="/dashboard/sites/new" className="demo-cta">
              Create yours →
            </Link>
          </div>
        </nav>
      )}

      <InvitationView
        doc={doc}
        previewBanner={
          isPreview
            ? { label: "Draft Preview", expiresAt: previewExpiresAt }
            : undefined
        }
        footerSlot={
          showRsvp ? (
            <section className="inv-section inv-rsvp-sec">
              <div className="inv-container">
                <p className="inv-eyebrow">Kindly Respond</p>
                <h2 className="inv-heading">RSVP</h2>
                <RsvpForm slug={slug} />
              </div>
            </section>
          ) : isPreview ? (
            <section className="inv-section inv-rsvp-sec">
              <div className="inv-container">
                <p className="inv-eyebrow">Preview Mode</p>
                <h2 className="inv-heading">RSVP opens once published</h2>
                <p className="muted">
                  Guest RSVP submissions are disabled on draft preview links.
                </p>
              </div>
            </section>
          ) : undefined
        }
      />
    </>
  );
}
