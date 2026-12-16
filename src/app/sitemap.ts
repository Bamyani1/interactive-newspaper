import type { MetadataRoute } from "next";
import { getEditionsList } from "@/src/lib/editions-server";
import { SITE_URL } from "@/src/lib/site-url";

const PAGES = ["/", "/ask", "/search", "/map", "/class", "/about", "/contact"];

// every page plus every edition, from the same cached list the date picker uses
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const editions = await getEditionsList();
  return [
    ...PAGES.map((page) => ({ url: `${SITE_URL}${page === "/" ? "" : page}` })),
    ...editions.map((edition) => ({ url: `${SITE_URL}/edition/${edition.date}` })),
  ];
}
