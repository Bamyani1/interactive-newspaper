/**
 * Pure parts of the map's story picker (scripts/map/pick-building-stories.ts):
 * the names each building goes by in the paper, the model's verdict schema,
 * and how verdicts become each building's list. No I/O here, so it is tested
 * without the database or the model.
 */

import type {
  BuildingStoriesFile,
  BuildingStory,
  StoryKind,
} from "@/features/campus-map/lib/stories";

/** At most this many stories on a building's card. */
export const MAX_STORIES = 12;

/**
 * Names the paper uses for each entry on the map: the drawn buildings, the
 * other places, people and traditions drawn on the sheet, and the buildings
 * built since 1936. Matched as whole words, case-insensitive, in the headline
 * and text. Broad on purpose ("Edgar", "Selby" are also people): the model
 * sorts out who is who.
 */
export const BUILDING_NAMES: Record<string, string[]> = {
  "elliott-hall": ["Elliott Hall"],
  "stuyvesant-hall": ["Stuyvesant", "Stuy"],
  "sanborn-hall": ["Sanborn"],
  "edwards-gym": ["Edwards Gym", "Edwards Gymnasium", "Edwards"],
  "sturges-hall": ["Sturges"],
  "slocum-library": ["Slocum"],
  "gray-chapel": ["Gray Chapel"],
  "merrick-hall": ["Merrick"],
  "edgar-hall": ["Edgar Hall", "Edgar"],
  "student-observatory": ["Student Observatory"],
  "selby-stadium": ["Selby"],
  "monnett-hall": ["Monnett"],
  // other places, people and traditions drawn on the 1936 sheet
  "austin-hall": ["Austin Hall"],
  "gauthier-home": ["Gauthier"],
  "lyon-art-hall": ["Lyon Art Hall", "Lyon Hall"],
  "greek-row": [
    "fraternity",
    "fraternities",
    "sorority",
    "sororities",
    "Greek",
    "Greeks",
    "Panhellenic",
    "Interfraternity",
    "IFC",
  ],
  buns: ["Bun's", "Bun’s", "Buns"],
  "strand-theater": ["Strand Theater", "Strand Theatre", "Strand"],
  "transcript-office": ["Transcript", "Le Bijou"],
  "sulphur-spring": ["Sulphur Spring", "Sulphur Springs", "Sulfur Spring"],
  "branch-rickey-field": ["Branch Rickey", "Rickey"],
  "perkins-sign": ["Perkins Observatory"],
  "tug-of-war": ["tug-of-war", "tug of war", "Frosh", "beanie", "beanies", "pajama rush"],
  // built since 1936: listed beside the map, not drawn on it
  "beeghly-library": ["Beeghly"],
  "chappelear-drama-center": ["Chappelear"],
  "smith-hall": ["Smith Hall"],
  "branch-rickey-arena": [
    "Branch Rickey Arena",
    "Rickey Arena",
    "Branch Rickey Physical Education Center",
    "Branch Rickey Center",
  ],
  "hamilton-williams": ["Hamilton-Williams", "Hamilton Williams", "Ham-Wil", "HWCC"],
  "welch-hall": ["Welch Hall"],
  "bashford-hall": ["Bashford Hall"],
  "thomson-hall": ["Thomson Hall"],
  "phillips-hall": ["Phillips Hall"],
  "science-center": ["Schimmel", "Conrades", "Wetherell", "Science Center"],
};

/**
 * Entries whose names are everyday words in the paper ("fraternity",
 * "Transcript"): an article is a candidate only when its headline names them.
 */
export const HEADLINE_ONLY: ReadonlySet<string> = new Set(["greek-row", "transcript-office"]);

/** Postgres case-insensitive whole-word pattern for one building's names. */
export function namePattern(names: string[]): string {
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"));
  return `\\m(${escaped.join("|")})\\M`;
}

export type Verdict = StoryKind | "passing" | "not_this_building";

export interface BuildingVerdict {
  building_id: string;
  verdict: Verdict;
  confidence: number;
  reason: string;
  evidence: string;
}

export function verdictSchema(buildingIds: string[]) {
  return {
    type: "object",
    properties: {
      buildings: {
        type: "array",
        items: {
          type: "object",
          properties: {
            building_id: { type: "string", enum: buildingIds },
            verdict: {
              type: "string",
              enum: ["about", "moment", "passing", "not_this_building"],
            },
            confidence: { type: "number" },
            reason: { type: "string" },
            evidence: { type: "string" },
          },
          required: ["building_id", "verdict", "confidence", "reason", "evidence"],
          additionalProperties: false,
        },
      },
    },
    required: ["buildings"],
    additionalProperties: false,
  } as const;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Keep a verdict only when it names a building the article was matched on,
 * its evidence is printed in the article, and its reason is usable.
 */
export function checkVerdict(
  v: BuildingVerdict,
  candidates: string[],
  articleText: string
): BuildingVerdict | null {
  if (!candidates.includes(v.building_id)) return null;
  if (!["about", "moment", "passing", "not_this_building"].includes(v.verdict)) return null;
  const evidence = squash(v.evidence ?? "");
  if (evidence.length < 4 || !squash(articleText).includes(evidence)) return null;
  const reason = (v.reason ?? "").replace(/\s+/g, " ").trim();
  if (reason.length < 8 || reason.length > 200) return null;
  const confidence = Math.min(1, Math.max(0, Number(v.confidence) || 0));
  return { ...v, reason, confidence };
}

export interface Candidate {
  articleId: string;
  editionDate: string;
  headline: string;
  verdict: BuildingVerdict;
}

/**
 * One building's list: stories about it first, then notable moments in it,
 * each by confidence; one per decade before a decade gets a second, so the
 * card spans the building's years. Shown oldest first.
 */
export function pickStories(
  candidates: Candidate[],
  excluded: string[],
  max = MAX_STORIES
): BuildingStory[] {
  const kindRank = (k: Verdict) => (k === "about" ? 0 : 1);
  const ranked = candidates
    .filter(
      (c) =>
        (c.verdict.verdict === "about" || c.verdict.verdict === "moment") &&
        !excluded.includes(c.articleId) &&
        c.headline.trim().length >= 3
    )
    .sort(
      (a, b) =>
        kindRank(a.verdict.verdict) - kindRank(b.verdict.verdict) ||
        b.verdict.confidence - a.verdict.confidence ||
        a.editionDate.localeCompare(b.editionDate)
    );
  const chosen: Candidate[] = [];
  const decades = new Set<string>();
  for (const c of ranked) {
    const decade = c.editionDate.slice(0, 3);
    if (chosen.length < max && !decades.has(decade)) {
      chosen.push(c);
      decades.add(decade);
    }
  }
  for (const c of ranked) {
    if (chosen.length >= max) break;
    if (!chosen.includes(c)) chosen.push(c);
  }
  return chosen
    .sort((a, b) => a.editionDate.localeCompare(b.editionDate))
    .map((c) => ({
      articleId: c.articleId,
      editionDate: c.editionDate,
      headline: c.headline.trim(),
      kind: c.verdict.verdict as StoryKind,
      reason: c.verdict.reason,
    }));
}

/**
 * The new file: fresh picks per entry, earlier exclusions and photos kept.
 * With `only`, the run read just those entries, and every other entry keeps
 * its earlier list untouched.
 */
export function buildStoriesFile(
  previous: BuildingStoriesFile,
  byBuilding: Record<string, Candidate[]>,
  model: string,
  generatedAt: string,
  only?: readonly string[]
): BuildingStoriesFile {
  const buildings: BuildingStoriesFile["buildings"] = {};
  for (const id of Object.keys(BUILDING_NAMES)) {
    const before = previous.buildings[id];
    if (only && !only.includes(id)) {
      buildings[id] = before ?? { stories: [], excluded: [], photo: null };
      continue;
    }
    const excluded = before?.excluded ?? [];
    const photo = before?.photo ?? null;
    buildings[id] = { stories: pickStories(byBuilding[id] ?? [], excluded), excluded, photo };
  }
  return { generatedAt, model, buildings };
}
