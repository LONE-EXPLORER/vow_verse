import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import { Cormorant_Garamond, Tiro_Devanagari_Hindi } from "next/font/google";
import { toCssVars, traditionalIndian } from "@vowverse/themes";
import "./globals.css";

const display = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["600"],
  display: "swap",
  preload: true,
  variable: "--font-display",
});

const deva = Tiro_Devanagari_Hindi({
  subsets: ["devanagari"],
  weight: "400",
  display: "swap",
  preload: false,
  variable: "--font-deva",
});

export const metadata: Metadata = {
  title: "Vowverse",
  description: "Immersive wedding invitations",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${display.variable} ${deva.variable}`}
      style={toCssVars(traditionalIndian) as CSSProperties}
    >
      <body>{children}</body>
    </html>
  );
}
