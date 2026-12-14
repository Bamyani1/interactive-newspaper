/**
 * Where the map's deep-zoom tiles live. Production serves them from R2
 * (`IMAGE_BASE_URL/map/tiles/`, uploaded by `npm run map:tiles:upload`);
 * local dev from `public/map-tiles/` (git-ignored, 182 MB).
 *
 * The descriptors are given inline, so the viewer never fetches a .dzi file:
 * tiles load as plain images, which needs no CORS rule on the bucket.
 */

export interface DeepZoomSource {
  Image: {
    xmlns: string;
    Url: string;
    Format: string;
    Overlap: string;
    TileSize: string;
    Size: { Width: string; Height: string };
  };
}

/** A layer placed in the print's coordinates (the print is 1 wide, top-left at 0,0). */
export interface PlacedSource {
  source: DeepZoomSource;
  x: number;
  y: number;
  width: number;
}

/** The bigger sheet around the print: its sky, fields and trees fading out into
    plain paper past its edges, drawn in AI Studio from the print. */
export interface Sheet {
  /** The whole sheet, under the print */
  under: PlacedSource;
  /** Over the print, only what the drawing adds in the print's blank border,
      so its trees and lines run on into the print */
  edges: PlacedSource;
}

export interface MapTiles {
  /** The sharpened print */
  restored: DeepZoomSource;
  sheet: Sheet;
}

function deepZoom(root: string, name: string, format: string, width: number, height: number) {
  return {
    Image: {
      xmlns: "http://schemas.microsoft.com/deepzoom/2008",
      Url: `${root}/${name}_files/`,
      Format: format,
      Overlap: "1",
      TileSize: "256",
      Size: { Width: String(width), Height: String(height) },
    },
  };
}

/** Tile sources for the given image base URL (none in local dev). */
export function mapTiles(imageBaseUrl: string | undefined): MapTiles {
  const base = imageBaseUrl?.replace(/\/$/, "");
  const root = base ? `${base}/map/tiles` : "/map-tiles";
  return {
    restored: deepZoom(root, "restored", "jpeg", 26888, 18538),
    sheet: {
      under: {
        source: deepZoom(root, "sheet", "jpeg", 9344, 7008),
        x: -0.150195,
        y: -0.143043,
        width: 1.30039,
      },
      edges: {
        source: deepZoom(root, "edges", "png", 7202, 4970),
        x: -0.0011456,
        y: -0.0010911,
        width: 1.0022913,
      },
    },
  };
}
