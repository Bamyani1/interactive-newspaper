import { describe, it, expect, vi, afterEach } from "vitest";
import OpenSeadragon from "openseadragon";
import nextConfig from "../../next.config";
import { mapTiles, type DeepZoomSource } from "@/features/campus-map/lib/tiles";

/** The tile source OpenSeadragon builds from a descriptor, as the viewer does */
function tileSource(source: DeepZoomSource) {
  const dzi = OpenSeadragon.DziTileSource as unknown as {
    new (options: object): OpenSeadragon.TileSource;
    prototype: { configure: (data: object, url: string) => object };
  };
  return new dzi(dzi.prototype.configure(source, ""));
}

/** Every tile of the top level, with its pixel box */
function topTiles(source: DeepZoomSource) {
  const width = Number(source.Image.Size.Width);
  const height = Number(source.Image.Size.Height);
  const level = Math.ceil(Math.log2(Math.max(width, height)));
  const tiles = [];
  for (let x = 0; x * 256 < width; x++) {
    for (let y = 0; y * 256 < height; y++) {
      // a tile's pixels, its one-pixel overlap included
      const box = {
        x0: Math.max(x * 256 - 1, 0),
        y0: Math.max(y * 256 - 1, 0),
        x1: Math.min((x + 1) * 256 + 1, width),
        y1: Math.min((y + 1) * 256 + 1, height),
      };
      tiles.push({ level, x, y, box });
    }
  }
  return tiles;
}

describe("map tile layers", () => {
  const tiles = mapTiles();

  it("fetches every tile of the print", () => {
    const print = tileSource(tiles.restored);
    expect(topTiles(tiles.restored).every((t) => print.tileExists(t.level, t.x, t.y))).toBe(true);
  });

  it("never fetches a sheet tile the print hides, and fetches every other", () => {
    const { source, x, y, width } = tiles.sheet.under;
    const sheet = tileSource(source);
    // the print, in sheet pixels
    const k = Number(source.Image.Size.Width) / width;
    const print = { x0: -x * k, y0: -y * k, x1: (1 - x) * k, y1: (18538 / 26888 - y) * k };
    let skipped = 0;
    for (const t of topTiles(source)) {
      const hidden =
        t.box.x0 >= print.x0 &&
        t.box.x1 <= print.x1 &&
        t.box.y0 >= print.y0 &&
        t.box.y1 <= print.y1;
      const fetched = sheet.tileExists(t.level, t.x, t.y);
      if (!hidden) expect(fetched, `tile ${t.x},${t.y} shows past the print`).toBe(true);
      if (!fetched) skipped++;
    }
    // most of the sheet lies under the print
    expect(skipped).toBeGreaterThan(300);
  });

  it("fetches the edge layer's drawn border and skips only its blank middle", () => {
    const edges = tileSource(tiles.sheet.edges.source);
    const all = topTiles(tiles.sheet.edges.source);
    const skipped = all.filter((t) => !edges.tileExists(t.level, t.x, t.y));
    // the border tiles are all fetched (the blank middle is cols 1-25, rows 1-17)
    for (const t of skipped) {
      expect(t.x >= 1 && t.x <= 25 && t.y >= 1 && t.y <= 17, `tile ${t.x},${t.y}`).toBe(true);
    }
    expect(skipped).toHaveLength(25 * 17);
  });

  it("fetches a lower level's tile wherever it holds any of the border", () => {
    const sheet = tileSource(tiles.sheet.under.source);
    // the one tile of level 8 holds the whole sheet
    expect(sheet.tileExists(8, 0, 0)).toBe(true);
  });
});

describe("map tile address", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sends /map-tiles/ on to R2 when IMAGE_BASE_URL is set", async () => {
    vi.stubEnv("IMAGE_BASE_URL", "https://pub-x.r2.dev/");
    expect(await nextConfig.rewrites?.()).toMatchObject({
      beforeFiles: [
        { source: "/map-tiles/:path*", destination: "https://pub-x.r2.dev/map/tiles/:path*" },
      ],
    });
  });

  it("leaves /map-tiles/ to public/ without one", async () => {
    vi.stubEnv("IMAGE_BASE_URL", "");
    expect(await nextConfig.rewrites?.()).toEqual([]);
  });

  it("asks Vercel to keep a copy of each tile", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    expect(rules.find((r) => r.source === "/map-tiles/:path*")?.headers).toContainEqual({
      key: "x-vercel-enable-rewrite-caching",
      value: "1",
    });
  });
});
