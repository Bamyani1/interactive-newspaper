/**
 * Buildings on the 1936 sheet: the location records joined with the outlines
 * traced from the drawing (scripts/map/outlines.py). Outline points are
 * full-resolution image pixels; OpenSeadragon's viewport units are fractions
 * of the image width on both axes.
 */
import locationsData from "@/features/campus-map/data/locations.json";
import outlinesData from "@/features/campus-map/data/outlines.json";

export const IMAGE = { width: 15064, height: 10386 } as const;

type Ring = number[][];

export interface Building {
  id: string;
  name: string;
  shortName: string;
  yearBuilt?: number;
  yearAcquired?: number;
  shortDescription?: string;
  longDescription?: string;
  tags: string[];
  /** SVG path in image pixels */
  path: string;
  /** bounding box in image pixels */
  box: { x: number; y: number; w: number; h: number };
}

const outlines = outlinesData as Record<string, Ring[]>;

function pathOf(rings: Ring[]): string {
  return rings.map((r) => `M${r.map(([x, y]) => `${x} ${y}`).join("L")}Z`).join("");
}

function boxOf(rings: Ring[], fallback: { x: number; y: number }) {
  const pts = rings.flat();
  if (!pts.length) return { x: fallback.x - 200, y: fallback.y - 200, w: 400, h: 400 };
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export const BUILDINGS: Building[] = locationsData.locations.map((loc) => {
  const rings = outlines[loc.id] ?? [];
  // location coordinates are viewport units (fractions of the width)
  const point = { x: loc.coordinates.x * IMAGE.width, y: loc.coordinates.y * IMAGE.width };
  return {
    id: loc.id,
    name: loc.name,
    shortName: loc.shortName,
    yearBuilt: loc.yearBuilt,
    yearAcquired: "yearAcquired" in loc ? (loc.yearAcquired as number) : undefined,
    shortDescription: loc.shortDescription,
    longDescription: loc.longDescription,
    tags: loc.tags,
    path: pathOf(rings),
    box: boxOf(rings, point),
  };
});

export const BUILDING_BY_ID = new Map(BUILDINGS.map((b) => [b.id, b]));

/** A building's box in viewport units, padded for context, and never smaller than ~1400 px of the sheet. */
export function viewportBox(b: Building, pad = 0.6) {
  const w = Math.max(b.box.w * (1 + 2 * pad), 1400);
  const h = Math.max(b.box.h * (1 + 2 * pad), 1000);
  const cx = b.box.x + b.box.w / 2;
  const cy = b.box.y + b.box.h / 2;
  return {
    cx: cx / IMAGE.width,
    cy: cy / IMAGE.width,
    w: w / IMAGE.width,
    h: h / IMAGE.width,
  };
}

/** Lowercase text a search query is matched against. */
export function searchText(b: Building) {
  return [b.name, b.shortName, ...b.tags, b.yearBuilt ?? ""].join(" ").toLowerCase();
}
