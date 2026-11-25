import Link from "next/link";
import { SCENE_LIST } from "@vowverse/scenes";
import { TEMPLATE_LIST } from "@vowverse/template-engine";
import { THEME_LIST } from "@vowverse/themes";
import { ThemeSwatchRow } from "@vowverse/ui";

export default function Home() {
  return (
    <div className="landing-shell">
      <header className="site-header">
        <Link href="/" className="brand-mark">
          Vowverse
        </Link>
        <nav className="site-nav" aria-label="Primary">
          <Link href="/demo">Live Demo</Link>
          <Link href="/dashboard/sites/new">Studio</Link>
          <Link href="/dashboard">Dashboard</Link>
          <Link href="/login" className="btn btn-sm">
            Sign in
          </Link>
        </nav>
      </header>

      <main>
        <section className="landing-hero">
          <p className="invocation" lang="hi">
            ॥ श्री गणेशाय नमः ॥
          </p>
          <h1 className="landing-title">
            Immersive wedding invitations, built to share in minutes.
          </h1>
          <p className="landing-lead">
            Choose a curated template and color palette, preview drafts privately
            with your family, publish with one click, and collect RSVPs with CSV
            export.
          </p>
          <div className="landing-actions">
            <Link href="/dashboard/sites/new" className="btn">
              Create your invitation
            </Link>
            <Link href="/demo" className="btn btn-ghost">
              Explore live demo →
            </Link>
          </div>
        </section>

        <section className="landing-section">
          <div className="landing-inner">
            <p className="inv-eyebrow">Templates</p>
            <h2>Three editorial &amp; ceremonial layouts</h2>
            <div className="showcase-grid">
              {TEMPLATE_LIST.map((tpl) => (
                <article key={tpl.id} className="showcase-card">
                  <h3>{tpl.name}</h3>
                  <p className="muted">{tpl.tagline}</p>
                  <Link
                    href={`/demo?template=${tpl.id}&theme=${tpl.defaultTheme}&scene=${tpl.defaultScene}`}
                    className="showcase-link"
                  >
                    Preview {tpl.name} →
                  </Link>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-section">
          <div className="landing-inner">
            <p className="inv-eyebrow">Color Themes</p>
            <h2>Four handcrafted palettes</h2>
            <div className="showcase-grid showcase-grid-4">
              {THEME_LIST.map((th) => (
                <article key={th.id} className="showcase-card">
                  <ThemeSwatchRow theme={th} />
                  <h3>{th.name}</h3>
                  <p className="muted">{th.tagline}</p>
                  <Link
                    href={`/demo?theme=${th.id}`}
                    className="showcase-link"
                  >
                    Try {th.name} →
                  </Link>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-section">
          <div className="landing-inner">
            <p className="inv-eyebrow">3D Opening Scenes</p>
            <h2>Sculpted GLB scenes with device-aware fallbacks</h2>
            <div className="showcase-grid">
              {SCENE_LIST.map((sc) => (
                <article key={sc.id} className="showcase-card">
                  <h3>{sc.name}</h3>
                  <p className="muted">{sc.description}</p>
                  <Link
                    href={`/demo?scene=${sc.id}`}
                    className="showcase-link"
                  >
                    View {sc.name} →
                  </Link>
                </article>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
