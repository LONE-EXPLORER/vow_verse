import type {
  ButtonHTMLAttributes,
  CSSProperties,
  HTMLAttributes,
  ReactNode,
} from "react";
import type { TemplateId } from "@vowverse/contracts";
import type { ThemeTokens } from "@vowverse/themes";
import {
  buildThemeSurfaceProps,
  buttonClassName,
  statusBadgeClassName,
  uiClassNames,
  type ButtonSize,
  type ButtonVariant,
  type DividerLayout,
  type StatusTone,
} from "./helpers";

export interface ThemeSurfaceProps extends HTMLAttributes<HTMLDivElement> {
  theme: ThemeTokens;
  templateId?: TemplateId;
  children: ReactNode;
}

/**
 * Applies a @vowverse/themes token set as CSS custom properties and data
 * attributes so child invitation templates and chrome adapt immediately.
 */
export function ThemeSurface({
  theme,
  templateId,
  className,
  style,
  children,
  ...rest
}: ThemeSurfaceProps) {
  const surface = buildThemeSurfaceProps(theme, templateId);
  return (
    <div
      {...rest}
      className={uiClassNames(
        templateId ? `inv-root inv-tpl-${templateId}` : undefined,
        className,
      )}
      data-theme={surface["data-theme"]}
      data-mode={surface["data-mode"]}
      data-template={surface["data-template"]}
      style={{ ...(surface.style as CSSProperties), ...style }}
    >
      {children}
    </div>
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({
  variant = "primary",
  size = "md",
  type = "button",
  className,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClassName(variant, size, className)}
      {...rest}
    />
  );
}

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: "default" | "showcase";
  children: ReactNode;
}

export function Card({
  variant = "default",
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={uiClassNames(
        variant === "showcase" ? "showcase-card" : "card",
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

export interface StatusBadgeProps {
  tone: StatusTone;
  children: ReactNode;
  className?: string;
}

export function StatusBadge({ tone, children, className }: StatusBadgeProps) {
  return (
    <span className={statusBadgeClassName(tone, className)}>{children}</span>
  );
}

export interface NoticeProps {
  tone?: "info" | "error";
  children: ReactNode;
  className?: string;
}

export function Notice({ tone = "info", children, className }: NoticeProps) {
  return (
    <p
      className={uiClassNames(tone === "error" ? "error" : "notice", className)}
      role={tone === "error" ? "alert" : "status"}
    >
      {children}
    </p>
  );
}

export interface ThemeSwatchRowProps {
  theme: ThemeTokens;
  className?: string;
}

/** Renders the four signature color tokens of a Vowverse theme palette. */
export function ThemeSwatchRow({ theme, className }: ThemeSwatchRowProps) {
  const swatches = [
    theme.colors.bg,
    theme.colors.primary,
    theme.colors.accent,
    theme.colors.gold,
  ];
  return (
    <div className={uiClassNames("swatch-row", className)} aria-hidden="true">
      {swatches.map((hex, i) => (
        <span key={`${theme.id}-${i}`} style={{ background: hex }} />
      ))}
    </div>
  );
}

export interface SectionHeaderProps {
  eyebrow?: string;
  heading: string;
  note?: string;
  className?: string;
}

export function SectionHeader({
  eyebrow,
  heading,
  note,
  className,
}: SectionHeaderProps) {
  return (
    <div className={className}>
      {eyebrow && <p className="inv-eyebrow">{eyebrow}</p>}
      <h2 className="inv-heading">{heading}</h2>
      {note && <p className="muted inv-note">{note}</p>}
    </div>
  );
}

export interface OrnamentalDividerProps {
  layout?: DividerLayout;
  className?: string;
}

/**
 * Lightweight inline SVG ornament tailored to each template layout so
 * invitations carry distinctive ceremonial framing with zero image requests.
 */
export function OrnamentalDivider({
  layout = "centered",
  className,
}: OrnamentalDividerProps) {
  if (layout === "editorial") {
    return (
      <div
        className={uiClassNames("inv-ornament inv-ornament-editorial", className)}
        aria-hidden="true"
      >
        <svg viewBox="0 0 180 12" width="140" height="10" fill="none">
          <line x1="0" y1="6" x2="124" y2="6" stroke="var(--c-gold)" strokeOpacity="0.65" strokeWidth="1" />
          <rect x="132" y="3" width="6" height="6" transform="rotate(45 135 6)" fill="var(--c-accent)" />
          <line x1="146" y1="6" x2="180" y2="6" stroke="var(--c-gold)" strokeOpacity="0.35" strokeWidth="1" />
        </svg>
      </div>
    );
  }

  if (layout === "courtyard") {
    return (
      <div
        className={uiClassNames("inv-ornament inv-ornament-courtyard", className)}
        aria-hidden="true"
      >
        <svg viewBox="0 0 220 20" width="180" height="16" fill="none">
          <path d="M8 10 H82" stroke="var(--c-gold)" strokeOpacity="0.55" strokeWidth="1" />
          <path d="M138 10 H212" stroke="var(--c-gold)" strokeOpacity="0.55" strokeWidth="1" />
          <path
            d="M92 10 Q101 2 110 10 Q119 18 128 10 Q119 2 110 10 Q101 18 92 10 Z"
            stroke="var(--c-gold)"
            strokeWidth="1.2"
            fill="var(--c-accent)"
            fillOpacity="0.28"
          />
          <circle cx="110" cy="10" r="2.5" fill="var(--c-gold)" />
        </svg>
      </div>
    );
  }

  return (
    <div
      className={uiClassNames("inv-ornament inv-ornament-centered", className)}
      aria-hidden="true"
    >
      <svg viewBox="0 0 220 18" width="180" height="14" fill="none">
        <line x1="10" y1="9" x2="88" y2="9" stroke="var(--c-gold)" strokeOpacity="0.55" strokeWidth="1" />
        <path d="M110 2 L117 9 L110 16 L103 9 Z" stroke="var(--c-gold)" strokeWidth="1.2" fill="var(--c-gold)" fillOpacity="0.25" />
        <circle cx="94" cy="9" r="1.8" fill="var(--c-gold)" />
        <circle cx="126" cy="9" r="1.8" fill="var(--c-gold)" />
        <line x1="132" y1="9" x2="210" y2="9" stroke="var(--c-gold)" strokeOpacity="0.55" strokeWidth="1" />
      </svg>
    </div>
  );
}
