import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // LAN ranges only, for on-device mobile testing against the dev server.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*"],
  // The map's tiles come through the site's own address: Vercel serves them
  // over HTTP/2 and keeps a copy, where R2's r2.dev host sends six at a time
  // and turns bursts away. Before public/ files, so the env var alone decides.
  async rewrites() {
    const base = process.env.IMAGE_BASE_URL?.replace(/\/$/, "");
    if (!base) return [];
    return {
      beforeFiles: [{ source: "/map-tiles/:path*", destination: `${base}/map/tiles/:path*` }],
      afterFiles: [],
      fallback: [],
    };
  },
  async headers() {
    return [
      {
        // keep R2's year-long cache on the CDN (the project predates Vercel
        // caching rewritten responses by default)
        source: "/map-tiles/:path*",
        headers: [{ key: "x-vercel-enable-rewrite-caching", value: "1" }],
      },
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          // Content-Security-Policy is set per-request in middleware.ts so
          // script-src can carry a fresh nonce (no 'unsafe-inline').
        ],
      },
    ];
  },
  images: {
    dangerouslyAllowSVG: true,
    contentDispositionType: "attachment",
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
    formats: ["image/avif", "image/webp"],
    minimumCacheTTL: 31_536_000,
    qualities: [75, 95],
    deviceSizes: [640, 828, 1200, 1920],
    imageSizes: [256, 384, 640],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "placehold.co",
      },
      {
        protocol: "https",
        hostname: "img.youtube.com",
      },
      {
        protocol: "https",
        hostname: "pub-*.r2.dev",
      },
    ],
    localPatterns: [
      {
        pathname: "/api/editions/**",
        search: "",
      },
    ],
  },
};

export default nextConfig;
