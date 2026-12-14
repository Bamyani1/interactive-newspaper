/**
 * Where the map's deep-zoom tiles live: always the site's own `/map-tiles/`.
 * With IMAGE_BASE_URL set, next.config.ts sends that path on to R2
 * (`IMAGE_BASE_URL/map/tiles/`, uploaded by `npm run map:tiles:upload`);
 * without it, `public/map-tiles/` serves them (git-ignored, 182 MB).
 *
 * The descriptors are given inline, so the viewer never fetches a .dzi file:
 * tiles load as plain images, which needs no CORS rule on the bucket.
 */

/** A part of an image, in its own pixels, that has anything drawn in it. */
interface DisplayRect {
  Rect: { X: string; Y: string; Width: string; Height: string; MinLevel: string; MaxLevel: string };
}

export interface DeepZoomSource {
  Image: {
    xmlns: string;
    Url: string;
    Format: string;
    Overlap: string;
    TileSize: string;
    Size: { Width: string; Height: string };
    /** When given, a tile outside every rect is never fetched */
    DisplayRect?: DisplayRect[];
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

interface Hole {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The whole image but a hole, as four bands round it, at every level. */
function frame(width: number, height: number, { x0, y0, x1, y1 }: Hole): DisplayRect[] {
  const MaxLevel = String(Math.ceil(Math.log2(Math.max(width, height))));
  const rect = (x: number, y: number, w: number, h: number): DisplayRect => ({
    Rect: {
      X: String(Math.floor(x)),
      Y: String(Math.floor(y)),
      Width: String(Math.ceil(w)),
      Height: String(Math.ceil(h)),
      MinLevel: "0",
      MaxLevel,
    },
  });
  return [
    rect(0, 0, width, y0),
    rect(0, y1, width, height - y1),
    rect(0, 0, x0, height),
    rect(x1, 0, width - x1, height),
  ];
}

function deepZoom(
  root: string,
  name: string,
  format: string,
  width: number,
  height: number,
  hole?: Hole
): DeepZoomSource {
  return {
    Image: {
      xmlns: "http://schemas.microsoft.com/deepzoom/2008",
      Url: `${root}/${name}_files/`,
      Format: format,
      Overlap: "1",
      TileSize: "256",
      Size: { Width: String(width), Height: String(height) },
      ...(hole && { DisplayRect: frame(width, height, hole) }),
    },
  };
}

const PRINT = { width: 26888, height: 18538 };
const SHEET = { width: 9344, height: 7008, x: -0.150195, y: -0.143043, across: 1.30039 };

/** The part of the sheet the print lies on, in sheet pixels, a little inside its
    edge: the print hides it, so it is never fetched. */
function underPrint(): Hole {
  const k = SHEET.width / SHEET.across; // sheet pixels to one print width
  const inside = 8;
  return {
    x0: -SHEET.x * k + inside,
    y0: -SHEET.y * k + inside,
    x1: (1 - SHEET.x) * k - inside,
    y1: (PRINT.height / PRINT.width - SHEET.y) * k - inside,
  };
}

/** The edge layer's empty middle: every full-size tile in here is blank,
    overlap included (checked tile by tile on 2026-12-14). */
const EDGES_EMPTY: Hole = { x0: 256, y0: 256, x1: 6656, y1: 4608 };

/** Tile sources for the given image base URL (none in local dev). */
export function mapTiles(): MapTiles {
  const root = "/map-tiles";
  return {
    restored: deepZoom(root, "restored", "jpeg", PRINT.width, PRINT.height),
    sheet: {
      under: {
        source: deepZoom(root, "sheet", "jpeg", SHEET.width, SHEET.height, underPrint()),
        x: SHEET.x,
        y: SHEET.y,
        width: SHEET.across,
      },
      edges: {
        source: deepZoom(root, "edges", "png", 7202, 4970, EDGES_EMPTY),
        x: -0.0011456,
        y: -0.0010911,
        width: 1.0022913,
      },
    },
  };
}
