import { describe, expect, it, vi } from "vitest";

vi.mock("@/src/lib/editions-server", () => ({
  getEditionsList: async () => [{ date: "2006-04-20" }, { date: "1950-01-11" }],
}));

import robots from "@/src/app/robots";
import sitemap from "@/src/app/sitemap";

describe("robots.txt", () => {
  it("opens the pages but not the API or the dev pages", () => {
    const { rules, sitemap: map } = robots();
    expect(rules).toEqual({ userAgent: "*", allow: "/", disallow: ["/api/", "/dev/"] });
    expect(map).toMatch(/\/sitemap\.xml$/);
  });
});

describe("sitemap.xml", () => {
  it("lists every page and every edition", async () => {
    const urls = (await sitemap()).map((entry) => new URL(entry.url).pathname);
    expect(urls).toEqual([
      "/",
      "/ask",
      "/search",
      "/map",
      "/class",
      "/about",
      "/contact",
      "/edition/2006-04-20",
      "/edition/1950-01-11",
    ]);
  });
});
