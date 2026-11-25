import type { ReactNode } from "react";
import type { SiteDocument } from "@vowverse/contracts";
import { compileSiteDocument } from "@vowverse/template-engine";
import {
  OrnamentalDivider,
  SectionHeader,
  ThemeSurface,
} from "@vowverse/ui";
import { OpeningScene } from "./OpeningScene";

const dateFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function formatEventDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "Date to be announced";
  return dateFmt.format(parsed);
}

function isSafeExternalUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export interface InvitationViewProps {
  doc: SiteDocument;
  previewBanner?: {
    expiresAt?: string;
    label?: string;
  };
  /** Disables 3D WebGL inside compact editor previews for instant responsiveness. */
  disable3d?: boolean;
  /** Optional footer slot (e.g., RsvpForm on public published sites). */
  footerSlot?: ReactNode;
}

export function InvitationView({
  doc,
  previewBanner,
  disable3d = false,
  footerSlot,
}: InvitationViewProps) {
  const compiled = compileSiteDocument(doc);
  const { template, theme, scene, sections } = compiled;

  return (
    <ThemeSurface theme={theme} templateId={template.id}>
      {previewBanner && (
        <div className="preview-banner" role="status">
          <strong>{previewBanner.label ?? "Draft Preview"}</strong>
          <span>
            {previewBanner.expiresAt
              ? `Private link · expires ${formatEventDate(previewBanner.expiresAt)}`
              : "Private draft preview · not visible publicly"}
          </span>
        </div>
      )}

      <main className="inv-main">
        {sections.map((section, idx) => {
          switch (section.kind) {
            case "opening":
              return (
                <section key={`opening-${idx}`} className="inv-section inv-opening">
                  <div className="inv-container inv-opening-grid">
                    <div className="inv-opening-copy">
                      <p className="invocation" lang="hi">
                        {section.invocation}
                      </p>
                      {section.subtitle && (
                        <p className="inv-subtitle">{section.subtitle}</p>
                      )}
                      <h1 className="names">
                        <span>{doc.bride.firstName}</span>{" "}
                        <span className="amp">&amp;</span>{" "}
                        <span>{doc.groom.firstName}</span>
                      </h1>
                      <OrnamentalDivider layout={template.layout} />
                      {doc.hashtag && <p className="inv-hashtag">{doc.hashtag}</p>}
                    </div>
                    <div className="inv-opening-visual">
                      <OpeningScene
                        sceneId={scene.id}
                        accentColor={theme.colors.accent}
                        goldColor={theme.colors.gold}
                        primaryColor={theme.colors.primary}
                        disable3d={disable3d}
                      />
                    </div>
                  </div>
                </section>
              );

            case "couple":
              return (
                <section key={`couple-${idx}`} className="inv-section inv-couple">
                  <div className="inv-container">
                    <SectionHeader
                      eyebrow="Together Forever"
                      heading={section.heading}
                    />
                    <OrnamentalDivider layout={template.layout} />
                    <div className="inv-couple-cards">
                      <article className="inv-person-card">
                        <span className="inv-role-label">The Bride</span>
                        <h3>
                          {doc.bride.firstName}
                          {doc.bride.lastName ? ` ${doc.bride.lastName}` : ""}
                        </h3>
                        {doc.bride.parents && (
                          <p className="muted">{doc.bride.parents}</p>
                        )}
                      </article>
                      <article className="inv-person-card">
                        <span className="inv-role-label">The Groom</span>
                        <h3>
                          {doc.groom.firstName}
                          {doc.groom.lastName ? ` ${doc.groom.lastName}` : ""}
                        </h3>
                        {doc.groom.parents && (
                          <p className="muted">{doc.groom.parents}</p>
                        )}
                      </article>
                    </div>
                    {section.story && (
                      <p className="inv-story">{section.story}</p>
                    )}
                  </div>
                </section>
              );

            case "events":
              return (
                <section key={`events-${idx}`} className="inv-section inv-events-sec">
                  <div className="inv-container">
                    <SectionHeader
                      eyebrow="Itinerary"
                      heading={section.heading}
                      note={section.note}
                    />
                    <OrnamentalDivider layout={template.layout} />
                    <ul className="events">
                      {section.events.map((ev) => (
                        <li key={ev.id} className="event">
                          <div className="event-header">
                            <h3>{ev.name}</h3>
                            {ev.dressCode && (
                              <span className="event-dress">
                                Dress code: {ev.dressCode}
                              </span>
                            )}
                          </div>
                          <p className="event-date">{formatEventDate(ev.startsAt)}</p>
                          <p className="muted">{ev.venue}</p>
                          {isSafeExternalUrl(ev.mapUrl) && (
                            <p className="event-map">
                              <a
                                href={ev.mapUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                View location on map →
                              </a>
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              );
          }
        })}
        {footerSlot}
      </main>
    </ThemeSurface>
  );
}
