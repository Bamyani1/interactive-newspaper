import localFont from "next/font/local";

// The map's own lettering, self-hosted like the site's fonts (latin subset,
// from Fontsource; OFL licences beside them). Only this page loads them.
const alegreya = localFont({
  variable: "--font-map-serif",
  display: "swap",
  src: [
    { path: "../fonts/alegreya-latin-wght-normal.woff2", weight: "400 900", style: "normal" },
    { path: "../fonts/alegreya-latin-wght-italic.woff2", weight: "400 900", style: "italic" },
  ],
  adjustFontFallback: "Times New Roman",
});

// capitals, like the map's banners
const alegreyaSC = localFont({
  variable: "--font-map-caps",
  display: "swap",
  src: [
    { path: "../fonts/alegreya-sc-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../fonts/alegreya-sc-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  adjustFontFallback: "Times New Roman",
});

const alegreyaSans = localFont({
  variable: "--font-map-sans",
  display: "swap",
  src: [{ path: "../fonts/alegreya-sans-latin-400-normal.woff2", weight: "400", style: "normal" }],
  adjustFontFallback: "Arial",
});

export default function MapLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className={`${alegreya.variable} ${alegreyaSC.variable} ${alegreyaSans.variable}`}>
      {children}
    </div>
  );
}
