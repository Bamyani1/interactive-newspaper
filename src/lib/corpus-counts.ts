import "server-only";
import { unstable_cache } from "next/cache";

export interface CorpusCounts {
  editionCount: number;
  articleCount: number;
  firstYear: number;
  lastYear: number;
}

/**
 * What the pages say when the database can't be read: the archive as served
 * on 2026-12-14. A database outage should render a plausible page rather than
 * one advertising nothing.
 */
export const FALLBACK_CORPUS: CorpusCounts = {
  editionCount: 367,
  articleCount: 12_183,
  firstYear: 1950,
  lastYear: 2006,
};

const year = (date: string | null, fallback: number) =>
  date ? Number(date.slice(0, 4)) : fallback;

async function readCorpusCountsUncached(): Promise<CorpusCounts> {
  // imported lazily: db.ts opens its Neon client at module load
  const { queryArchiveCoverage } = await import("@/src/lib/db");
  const stats = await queryArchiveCoverage({ timeoutMs: 2_000 });
  // throwing keeps an empty answer out of the cache
  if (!(stats.editionCount > 0 && stats.articleCount > 0)) throw new Error("empty coverage");
  return {
    editionCount: stats.editionCount,
    articleCount: stats.articleCount,
    firstYear: year(stats.earliestEditionDate, FALLBACK_CORPUS.firstYear),
    lastYear: year(stats.latestEditionDate, FALLBACK_CORPUS.lastYear),
  };
}

// refreshed with the editions list (tag "editions") or hourly
const cachedCorpusCounts = unstable_cache(readCorpusCountsUncached, ["corpus-counts-v1"], {
  tags: ["editions"],
  revalidate: 3_600,
});

/** The archive's size as Ask can search it, for page copy (Ask, About, Search). */
export async function readCorpusCounts(): Promise<CorpusCounts> {
  if (!process.env.DATABASE_URL) return FALLBACK_CORPUS;
  try {
    return await cachedCorpusCounts();
  } catch {
    // raced out or unreachable: a line of copy isn't worth failing the page
    return FALLBACK_CORPUS;
  }
}
