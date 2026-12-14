/**
 * Builds two data files for the campus map from the archive, with no model
 * calls:
 *
 * - src/features/campus-map/data/mentions.json: for every entry and year, how
 *   many stories name it and a few of them, for the map's year slider.
 * - src/features/campus-map/data/place-photos.json: every archive photo whose
 *   caption names the entry, oldest first, for the photo strip on its card.
 *   Photos listed under an entry's `excluded` are dropped and stay dropped.
 *
 *   npm run map:mentions
 *
 * Names are matched the same way as the story picker's candidates
 * (scripts/map/story-picks.ts), so a mention is a name in print, not a
 * judgment that the story is about the place.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureLocalShim } from "../db/lib/local-shim.mjs";
import { loadLocalEnv } from "../lib/local-env";
import type { MentionsFile, PlacePhotosFile } from "@/features/campus-map/lib/archive";
import { BUILDING_NAMES, HEADLINE_ONLY, namePattern } from "./story-picks";
import { MASKS, buildMentions, buildPhotos, mentionNames, type MatchedArticle } from "./mention-data";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../..");
const DATA = path.join(repoRoot, "src/features/campus-map/data");
const MENTIONS_PATH = path.join(DATA, "mentions.json");
const PHOTOS_PATH = path.join(DATA, "place-photos.json");

async function main() {
  loadLocalEnv(path.resolve(repoRoot, ".env.local"));
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  await ensureLocalShim(databaseUrl);
  const { createSql, describeDatabaseTarget } = await import("@/src/lib/sql");
  console.log(`[db] target: ${describeDatabaseTarget(databaseUrl)}`);
  const sql = createSql(databaseUrl);

  const editions = (await sql.query(
    `SELECT substr(edition_date, 1, 4) AS year, count(DISTINCT edition_date)::int AS n
       FROM articles GROUP BY 1 ORDER BY 1`
  )) as Array<{ year: string; n: number }>;

  const matched: Record<string, MatchedArticle[]> = {};
  for (const id of Object.keys(BUILDING_NAMES)) {
    const pattern = namePattern(mentionNames(id));
    // blank out phrases where the name means something else (see MASKS)
    const mask = (text: string) => (MASKS[id] ? `regexp_replace(${text}, $2, ' ', 'gi')` : text);
    const headline = mask(`coalesce(headline, '')`);
    const where = HEADLINE_ONLY.has(id)
      ? `${headline} ~* $1`
      : `${mask(`coalesce(headline, '') || ' ' || coalesce(body_plain, '')`)} ~* $1`;
    matched[id] = (await sql.query(
      `SELECT id, edition_date, coalesce(headline, '') AS headline,
              ${headline} ~* $1 AS in_headline,
              coalesce(image_urls, '[]'::jsonb) AS image_urls,
              coalesce(image_captions, '[]'::jsonb) AS image_captions
         FROM articles WHERE ${where}
        ORDER BY edition_date, id`,
      MASKS[id] ? [pattern, MASKS[id]] : [pattern]
    )) as MatchedArticle[];
  }

  const mentions: MentionsFile = buildMentions(
    Object.fromEntries(editions.map((e) => [e.year, e.n])),
    matched,
    new Date().toISOString()
  );
  writeFileSync(MENTIONS_PATH, `${JSON.stringify(mentions)}\n`);

  let previous: PlacePhotosFile = { generatedAt: null, places: {} };
  try {
    previous = JSON.parse(readFileSync(PHOTOS_PATH, "utf8")) as PlacePhotosFile;
  } catch {
    /* first run */
  }
  const photos = buildPhotos(previous, matched, BUILDING_NAMES, new Date().toISOString());
  writeFileSync(PHOTOS_PATH, `${JSON.stringify(photos, null, 2)}\n`);

  const count = (id: string) =>
    Object.values(mentions.places[id] ?? {}).reduce((n, y) => n + y.n, 0);
  for (const id of Object.keys(BUILDING_NAMES)) {
    console.log(`  ${id}: ${count(id)} mentions, ${photos.places[id]?.photos.length ?? 0} photos`);
  }
  console.log(`Wrote ${MENTIONS_PATH} and ${PHOTOS_PATH}.`);
}

const entryPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entryPath === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
