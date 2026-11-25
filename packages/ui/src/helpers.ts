import type { TemplateId } from "@vowverse/contracts";
import { toCssVars, type ThemeTokens } from "@vowverse/themes";

export type ButtonVariant = "primary" | "ghost" | "danger" | "link";
export type ButtonSize = "xs" | "sm" | "md";
export type StatusTone = "live" | "draft" | "preview";
export type DividerLayout = "centered" | "editorial" | "courtyard";

export function uiClassNames(
  ...parts: Array<string | false | null | undefined>
): string {
  return parts.filter(Boolean).join(" ");
}

export function buttonClassName(
  variant: ButtonVariant = "primary",
  size: ButtonSize = "md",
  extra?: string,
): string {
  if (variant === "link") {
    return uiClassNames("link-btn", extra);
  }
  return uiClassNames(
    "btn",
    variant === "ghost" && "btn-ghost",
    variant === "danger" && "btn-danger",
    size === "sm" && "btn-sm",
    size === "xs" && "btn-xs",
    extra,
  );
}

export function statusBadgeClassName(
  tone: StatusTone,
  extra?: string,
): string {
  return uiClassNames(
    "status-tag",
    tone === "live" ? "status-live" : "status-draft",
    extra,
  );
}

export function buildThemeSurfaceProps(
  theme: ThemeTokens,
  templateId?: TemplateId,
): {
  style: Record<string, string>;
  "data-theme": string;
  "data-mode": ThemeTokens["mode"];
  "data-template"?: TemplateId;
} {
  return {
    style: toCssVars(theme),
    "data-theme": theme.id,
    "data-mode": theme.mode,
    ...(templateId ? { "data-template": templateId } : {}),
  };
}
