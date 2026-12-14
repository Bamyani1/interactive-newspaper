/**
 * Pure parts of scripts/map/place-mentions.ts: which names count as a
 * mention, and how matched articles become the year counts and photo lists.
 * No I/O, so it is tested without the database.
 */

import type { BuildingPhoto } from "@/features/campus-map/lib/stories";
import type {
  MentionsFile,
  MentionStory,
  PlacePhotosFile,
} from "@/features/campus-map/lib/archive";
import { BUILDING_NAMES } from "./story-picks";

/** Stories listed per entry and year; the count covers them all. */
export const STORIES_PER_YEAR = 5;

/**
 * Tighter names where the picker's broad ones would count other things: the
 * picker has a model to sort out "Edwards" the person, a raw count does not.
 * Captions also credit "Transcript photo", so the paper's own entry is matched
 * on its staff and yearbook instead.
 */
const STRICT_NAMES: Record<string, string[]> = {
  "edwards-gym": ["Edwards Gym", "Edwards Gymnasium"],
  "edgar-hall": ["Edgar Hall"],
  "merrick-hall": ["Merrick Hall"],
  "strand-theater": ["Strand Theater", "Strand Theatre", "the Strand"],
  "branch-rickey-field": ["Branch Rickey"],
  "transcript-office": ["Le Bijou", "Transcript staff", "Transcript editors", "Transcript office"],
};

/**
 * Phrases blanked out before matching, where the name belongs to something
 * else: Branch Rickey the man is not the arena or the award named for him.
 * Written to work as both a Postgres and a JavaScript regex.
 */
export const MASKS: Record<string, string> = {
  "branch-rickey-field":
    "Branch\\s+Rickey\\s+(?:Arena|Cent(?:er|re)|Physical|P\\.\\s*E\\.|Field\\s*house|Gym\\w*|Award|Building|Complex|Pool)",
};

/** Text with an entry's masked phrases blanked out */
export function masked(id: string, text: string): string {
  const mask = MASKS[id];
  return mask ? text.replace(new RegExp(mask, "giu"), " ") : text;
}

/** The names one entry's mentions and photos are matched on. */
export function mentionNames(id: string): string[] {
  return STRICT_NAMES[id] ?? BUILDING_NAMES[id] ?? [];
}

/** JavaScript twin of the picker's Postgres pattern: whole words, any case and spacing. */
export function nameRegex(names: string[]): RegExp {
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"));
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${escaped.join("|")})(?![\\p{L}\\p{N}])`, "iu");
}

export interface MatchedArticle {
  id: string;
  edition_date: string;
  headline: string;
  /** The name is in the headline, not only the text */
  in_headline: boolean;
  image_urls: string[];
  image_captions: Array<string | null>;
}

/** Per entry and year: how many stories name it, and a few of them (headline mentions first). */
export function buildMentions(
  editions: Record<string, number>,
  matched: Record<string, MatchedArticle[]>,
  generatedAt: string,
  perYear = STORIES_PER_YEAR
): MentionsFile {
  const places: MentionsFile["places"] = {};
  for (const [id, articles] of Object.entries(matched)) {
    const byYear = new Map<string, MatchedArticle[]>();
    for (const a of articles) {
      const year = a.edition_date.slice(0, 4);
      byYear.set(year, [...(byYear.get(year) ?? []), a]);
    }
    const years: Record<string, { n: number; stories: MentionStory[] }> = {};
    for (const [year, list] of [...byYear].sort(([a], [b]) => a.localeCompare(b))) {
      const shown = list
        .filter((a) => a.headline.trim().length >= 3)
        .sort(
          (a, b) =>
            Number(b.in_headline) - Number(a.in_headline) ||
            a.edition_date.localeCompare(b.edition_date) ||
            a.id.localeCompare(b.id)
        )
        .slice(0, perYear)
        .sort((a, b) => a.edition_date.localeCompare(b.edition_date) || a.id.localeCompare(b.id))
        .map((a) => ({
          articleId: a.id,
          editionDate: a.edition_date,
          headline: a.headline.trim(),
        }));
      years[year] = { n: list.length, stories: shown };
    }
    places[id] = years;
  }
  return { generatedAt, editions, places };
}

/** Every photo whose caption names the entry, oldest first; excluded photos stay out. */
export function buildPhotos(
  previous: PlacePhotosFile,
  matched: Record<string, MatchedArticle[]>,
  names: Record<string, string[]>,
  generatedAt: string
): PlacePhotosFile {
  const places: PlacePhotosFile["places"] = {};
  for (const id of Object.keys(names)) {
    const excluded = previous.places[id]?.excluded ?? [];
    const re = nameRegex(mentionNames(id));
    const seen = new Set<string>();
    const photos: BuildingPhoto[] = [];
    for (const a of matched[id] ?? []) {
      a.image_urls.forEach((src, i) => {
        const caption = (a.image_captions[i] ?? "").replace(/\s+/g, " ").trim();
        if (!src || !caption || !re.test(masked(id, caption))) return;
        if (seen.has(src) || excluded.includes(src)) return;
        seen.add(src);
        photos.push({
          articleId: a.id,
          editionDate: a.edition_date,
          headline: a.headline.trim(),
          src,
          caption,
        });
      });
    }
    photos.sort((x, y) => x.editionDate.localeCompare(y.editionDate));
    places[id] = { photos, excluded };
  }
  return { generatedAt, places };
}
