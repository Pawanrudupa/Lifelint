import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

const youngSerif = localFont({
  src: "../fonts/young-serif-latin.woff2",
  weight: "400",
  style: "normal",
  variable: "--font-serif",
  display: "swap",
});

const schibstedGrotesk = localFont({
  src: "../fonts/schibsted-grotesk-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-sans",
  display: "swap",
});

const splineSansMono = localFont({
  src: "../fonts/spline-sans-mono-latin.woff2",
  weight: "400 600",
  style: "normal",
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Lifelint — Your life, linted.",
  description:
    "Reads your mail and calendar, checks that your commitments add up, and fixes what does not as reviewable patches you can undo.",
};

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: "#F5F4EE",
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
