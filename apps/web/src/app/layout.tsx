import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { PALETTE } from "@/lib/palette";
import "./globals.css";

const youngSerif = localFont({
  src: "../fonts/young-serif-latin.woff2",
  weight: "400",
  style: "normal",
  variable: "--font-serif",
  display: "swap",
  adjustFontFallback: "Times New Roman",
  preload: true,
});

const schibstedGrotesk = localFont({
  src: "../fonts/schibsted-grotesk-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-sans",
  display: "swap",
  adjustFontFallback: "Arial",
  preload: false,
});

const splineSansMono = localFont({
  src: "../fonts/spline-sans-mono-latin.woff2",
  weight: "400 600",
  style: "normal",
  variable: "--font-mono",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["Spline Sans Mono Fallback", "monospace"],
  preload: false,
});

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Lifelint — Your life, linted.",
    template: "%s · Lifelint",
  },
  description:
    "Reads your mail and calendar, checks that your commitments add up, and fixes what does not as reviewable patches you can undo.",
  applicationName: "Lifelint",
  keywords: [
    "commitment checker",
    "calendar lint",
    "MCP assistant",
    "reversible patches",
    "schedule integrity",
  ],
  openGraph: {
    type: "website",
    title: "Lifelint — Your promises are threads.",
    description:
      "Checks mail and calendar commitments against clear rules and prepares verified, reversible patches.",
    siteName: "Lifelint",
    url: "/",
  },
  twitter: {
    card: "summary_large_image",
    title: "Lifelint — Your life, linted.",
    description: "Your promises are threads. Lifelint finds the ones about to snag.",
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: PALETTE.cotton,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${youngSerif.variable} ${schibstedGrotesk.variable} ${splineSansMono.variable}`}
    >
      <body className="min-h-screen bg-cotton text-ink antialiased">{children}</body>
    </html>
  );
}
