import type { MetadataRoute } from "next";
import { SITE_URL } from "@/src/lib/site-url";

// pages are open to search engines; the API (searches cost database time, Ask
// costs money) and the internal dev pages are not
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/dev/"] },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
