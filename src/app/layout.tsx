import type { Metadata } from "next";
import { headers } from "next/headers";
import localFont from "next/font/local";
import "./globals.css";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { ArchiveProvider } from "@/features/archive";
import { ThemePrepaintScript } from "@/features/theme/components/ThemePrepaintScript";
import { MotionProvider } from "@/shared/motion/MotionProvider";
import { ErrorBoundary } from "@/shared";
import { getEditionsList } from "@/src/lib/editions-server";
import { SiteTracker } from "@/src/components/analytics/SiteTracker";
import { SITE_URL } from "@/src/lib/site-url";

const isVercelDeployment = process.env.VERCEL === "1";

// The site's two typefaces, self-hosted (latin subset, from Fontsource; OFL
// licences beside them), so builds fetch nothing from Google Fonts: Newsreader
// for headlines and reading, Libre Franklin for labels, buttons and data.
const newsreader = localFont({
  variable: "--font-newsreader",
  display: "swap",
  src: [
    { path: "./fonts/newsreader-latin-opsz-normal.woff2", weight: "200 800", style: "normal" },
    { path: "./fonts/newsreader-latin-opsz-italic.woff2", weight: "200 800", style: "italic" },
  ],
  // its letters run small: 6% up reads like Georgia at the same font-size
  declarations: [{ prop: "size-adjust", value: "106%" }],
  adjustFontFallback: "Times New Roman",
});

const libreFranklin = localFont({
  variable: "--font-franklin",
  display: "swap",
  src: [
    { path: "./fonts/libre-franklin-latin-wght-normal.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/libre-franklin-latin-wght-italic.woff2", weight: "100 900", style: "italic" },
  ],
  adjustFontFallback: "Arial",
});

const siteDescription =
  "Read Ohio Wesleyan's student newspaper, The Transcript, issue by issue from 1950 to 2006, and ask questions across its five decades.";

export const metadata: Metadata = {
  // absolute URLs for the link preview image; previews use the production host
  metadataBase: new URL(SITE_URL),
  title: "The Transcript Archive",
  description: siteDescription,
  openGraph: {
    type: "website",
    siteName: "The Transcript Archive",
    title: "The Transcript Archive",
    description: siteDescription,
  },
  twitter: { card: "summary_large_image" },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const editionDates = (await getEditionsList())
    .map((edition) => edition.date)
    .sort((a, b) => a.localeCompare(b));

  // Per-request CSP nonce set by middleware.ts; the pre-paint theme script
  // needs it to run under the nonce-based script-src (no 'unsafe-inline').
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    // the font variables sit on <html>, so the type tokens on :root resolve to them
    <html
      lang="en"
      className={`${newsreader.variable} ${libreFranklin.variable}`}
      suppressHydrationWarning
    >
      <head>
        <ThemePrepaintScript nonce={nonce} />
      </head>
      <body className="antialiased">
        <a className="skip-link" href="#main-content">
          Skip to main content
        </a>
        <MotionProvider>
          <ArchiveProvider initialEditions={editionDates}>
            <ErrorBoundary>{children}</ErrorBoundary>
          </ArchiveProvider>
        </MotionProvider>
        <SiteTracker />
        {isVercelDeployment ? <Analytics /> : null}
        {isVercelDeployment ? <SpeedInsights /> : null}
      </body>
    </html>
  );
}
