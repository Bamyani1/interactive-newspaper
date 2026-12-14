/**
 * Buildings on the 1936 sheet: the location records joined with the outlines
 * traced from the drawing (scripts/map/outlines.py). Outline points are
 * full-resolution image pixels; OpenSeadragon's viewport units are fractions
 * of the image width on both axes.
 */
import locationsData from "@/features/campus-map/data/locations.json";
import outlinesData from "@/features/campus-map/data/outlines.json";
import sinceData from "@/features/campus-map/data/since-1936.json";

export const IMAGE = { width: 15064, height: 10386 } as const;

type Ring = number[][];

/** Where a card's facts come from: a Transcript story, or a page on the web */
export interface FactSource {
  label: string;
  href?: string;
  story?: { articleId: string; editionDate: string; headline: string };
}

/** A building, a place drawn on the sheet (a person, a shop, a tradition), or one built since */
export type EntryKind = "building" | "place" | "since";

/** What a card shows about an entry */
export interface Entry {
  id: string;
  kind: EntryKind;
  name: string;
  shortName: string;
  yearBuilt?: number;
  yearAcquired?: number;
  yearGone?: number;
  note?: string;
  shortDescription?: string;
  longDescription?: string;
  tags: string[];
  sources: FactSource[];
}

export interface Building extends Entry {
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

interface EntryRecord {
  id: string;
  kind: string;
  name: string;
  shortName: string;
  yearBuilt?: number;
  yearAcquired?: number;
  yearGone?: number;
  note?: string;
  shortDescription?: string;
  longDescription?: string;
  tags: string[];
  sources: FactSource[];
}

function entryOf(rec: EntryRecord): Entry {
  return {
    id: rec.id,
    kind: rec.kind as EntryKind,
    name: rec.name,
    shortName: rec.shortName,
    yearBuilt: rec.yearBuilt,
    yearAcquired: rec.yearAcquired,
    yearGone: rec.yearGone,
    note: rec.note,
    shortDescription: rec.shortDescription,
    longDescription: rec.longDescription,
    tags: rec.tags,
    sources: rec.sources,
  };
}

const locations = locationsData.locations as (EntryRecord & { coordinates: { x: number; y: number } })[];

export const BUILDINGS: Building[] = locations.map((loc) => {
  const rings = outlines[loc.id] ?? [];
  // location coordinates are viewport units (fractions of the width)
  const point = { x: loc.coordinates.x * IMAGE.width, y: loc.coordinates.y * IMAGE.width };
  return { ...entryOf(loc), path: pathOf(rings), box: boxOf(rings, point) };
});

export const BUILDING_BY_ID = new Map(BUILDINGS.map((b) => [b.id, b]));

/** Buildings put up since the map was drawn: they have cards but no place on the sheet */
export const SINCE_1936: Entry[] = (sinceData.buildings as EntryRecord[])
  .map(entryOf)
  .sort((a, b) => (a.yearBuilt ?? 0) - (b.yearBuilt ?? 0));

/** Every entry with a card, drawn or not */
export const ENTRY_BY_ID = new Map<string, Entry>(
  [...BUILDINGS, ...SINCE_1936].map((e) => [e.id, e])
);

/** A building's box in viewport units, padded for context, and never smaller than ~1400 px of the sheet. */
export function viewportBox(b: Pick<Building, "box">, pad = 0.6) {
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
export function searchText(b: Entry) {
  return [b.name, b.shortName, ...b.tags, b.yearBuilt ?? ""].join(" ").toLowerCase();
}
