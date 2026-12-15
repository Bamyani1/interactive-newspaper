import "server-only";
import { unstable_cache } from "next/cache";
import { queryDuplicateCandidates, type DuplicateCandidate } from "@/src/lib/db";
import { dropDuplicates, type EditionPiece } from "@/src/lib/edition-rules";

/** The second copies the reader hides, from candidates in edition and print order. */
export function hiddenCopies(candidates: DuplicateCandidate[]): string[] {
  const editions = new Map<string, DuplicateCandidate[]>();
  for (const candidate of candidates) {
    editions.set(candidate.editionDate, [
      ...(editions.get(candidate.editionDate) ?? []),
      candidate,
    ]);
  }
  return [...editions.values()].flatMap((edition) =>
    dropDuplicates<EditionPiece>(edition).flatMap((kept) => kept.aliasIds ?? [])
  );
}

// refreshed with the editions list (tag "editions") or hourly
const cachedHiddenCopies = unstable_cache(
  async () => hiddenCopies(await queryDuplicateCandidates()),
  ["hidden-copies-v1"],
  { tags: ["editions"], revalidate: 3_600 }
);

/** Ids search leaves out; none if they can't be read, so search never fails on them. */
export async function getHiddenCopyIds(): Promise<string[]> {
  try {
    return await cachedHiddenCopies();
  } catch (error) {
    console.warn(
      "[search] duplicate copies unavailable:",
      error instanceof Error ? error.message : error
    );
    return [];
  }
}
