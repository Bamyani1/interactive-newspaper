/**
 * What the archive says about each map entry beyond its picked stories:
 * yearly mention counts for the year slider (loaded only when the slider
 * opens), and every captioned photo for the card's photo strip. Both files
 * are written by `npm run map:mentions`.
 */
import photosData from "@/features/campus-map/data/place-photos.json";
import type { BuildingPhoto, StoryRef } from "@/features/campus-map/lib/stories";

export type MentionStory = StoryRef;

export interface YearMentions {
  /** Stories that year naming the entry */
  n: number;
  /** A few of them, headline mentions first, oldest first */
  stories: MentionStory[];
}

export interface MentionsFile {
  generatedAt: string | null;
  /** Year -> editions of the paper in the archive */
  editions: Record<string, number>;
  /** Entry id -> year -> mentions */
  places: Record<string, Record<string, YearMentions>>;
}

export interface PlacePhotosFile {
  generatedAt: string | null;
  places: Record<string, { photos: BuildingPhoto[]; excluded: string[] }>;
}

const photos = photosData as PlacePhotosFile;

/** Every archive photo of the entry, oldest first. */
export function photosFor(id: string): BuildingPhoto[] {
  return photos.places[id]?.photos ?? [];
}

/** The mentions file, fetched as its own chunk the first time the slider opens. */
export function loadMentions(): Promise<MentionsFile> {
  return import("@/features/campus-map/data/mentions.json").then(
    (m) => (m.default ?? m) as unknown as MentionsFile
  );
}

/**
 * How brightly each entry glows in one year, 0 to 1: its share of the year's
 * busiest entry, on a square-root scale so quieter places still show. Years
 * differ a lot in how many editions survive, so entries are compared within
 * the year, never across years.
 */
export function glowFor(
  mentions: MentionsFile,
  year: string,
  ids: readonly string[]
): Record<string, number> {
  const counts = ids.map((id) => mentions.places[id]?.[year]?.n ?? 0);
  const top = Math.max(0, ...counts);
  const glow: Record<string, number> = {};
  ids.forEach((id, i) => {
    if (top > 0 && counts[i] > 0) glow[id] = Math.sqrt(counts[i] / top);
  });
  return glow;
}

/** The years the archive has editions for, oldest first. */
export function archiveYears(mentions: MentionsFile): string[] {
  return Object.keys(mentions.editions)
    .filter((y) => mentions.editions[y] > 0)
    .sort();
}
