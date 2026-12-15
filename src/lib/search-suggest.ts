// "Did you mean …?" for a search that matched nothing. The database picks the
// closest archive word for each query word (suggestSearchQuery in db.ts);
// these helpers decide which words to look up and rebuild the query.

const WORD = /^[a-z]{3,24}$/;
const OPERATORS = new Set(["or", "and", "not"]);

/** A known word is still swapped when the close word is this many times more common. */
export const COMMON_FACTOR = 20;

/** The plain words of a query worth checking, lowercased, without repeats. */
export function suggestionWords(query: string): string[] {
  const words = new Set<string>();
  for (const token of query.toLowerCase().split(/\s+/)) {
    const word = token.replace(/^[-"']+|["'.,;:!?]+$/g, "");
    if (WORD.test(word) && !OPERATORS.has(word)) words.add(word);
  }
  return [...words];
}

export interface WordMatch {
  word: string;
  /** articles the word itself appears in; null when the archive never uses it */
  own: number | null;
  closest: string | null;
  closestArticles: number | null;
}

/** The query with each unknown (or much rarer) word swapped; null if nothing changed. */
export function rebuildQuery(query: string, matches: WordMatch[]): string | null {
  const swaps = new Map<string, string>();
  for (const m of matches) {
    if (!m.closest || m.closestArticles == null) continue;
    if (m.own == null || m.own * COMMON_FACTOR <= m.closestArticles) swaps.set(m.word, m.closest);
  }
  if (swaps.size === 0) return null;
  return query
    .trim()
    .split(/(\s+)/)
    .map((token) => {
      const match = /^([-"']*)(.*?)(["'.,;:!?]*)$/.exec(token);
      if (!match) return token;
      const [, before, core, after] = match;
      const swap = swaps.get(core.toLowerCase());
      return swap ? `${before}${swap}${after}` : token;
    })
    .join("");
}
