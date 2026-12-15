/**
 * Citation rewriting shared by the answer renderer and "copy answer".
 *
 * Answers arrive with one of two citation shapes:
 *   - article ids: [YYYY-MM-DD-N] or [YYYY-MM-DD-N, YYYY-MM-DD-N, …]
 *   - [Source N], in turns saved before answers cited by article id
 *
 * Both are rewritten to the 1-based source index the reader actually
 * sees. The renderer turns them into anchors; the clipboard gets plain
 * [N] so a pasted answer keeps its evidence without dead links.
 *
 * Each pattern swallows the space in front of the citation, and the
 * space behind it when punctuation follows. Two visible defects came
 * from not doing that: the model writes "West Campus [id] ." with a
 * space before the full stop, which rendered as a floating "[3] ."; and
 * an agent citation that cannot be resolved is dropped entirely, which
 * left a bare " ." for the whole of an agent answer, since the source
 * list only arrives with the final frame. Trailing space is taken only
 * ahead of punctuation, so "[id] and" never becomes "[3]and".
 */

const CITATION_TRAILING = "(?:[ \\t]+(?=[.,;:!?]))?";

// The generator groups evidence as readily as it cites one article, so
// "[Source 1, Source 2]" (and the shorthand "[Source 3, 4]") has to
// resolve the same way the agent's comma-joined ids do. Matching only a
// lone [Source N] left those groups on screen as literal brackets.
const PIPELINE_CITATION_RE = new RegExp(
  `[ \\t]*\\[Source (\\d+(?:\\s*,\\s*(?:Source[ \\t]*)?\\d+)*)\\]${CITATION_TRAILING}`,
  "g"
);

const AGENT_CITATION_RE = new RegExp(
  `[ \\t]*\\[(\\d{4}-\\d{2}-\\d{2}-\\d+(?:\\s*,\\s*\\d{4}-\\d{2}-\\d{2}-\\d+)*)\\]${CITATION_TRAILING}`,
  "g"
);

/** Notes after a sentence: it rests on the archive's own records. */
export const ANSWER_NOTES = {
  archive: {
    label: "archive",
    title: "From the archive's own records: counts and dates over every issue it holds",
  },
} as const;

export type AnswerNote = keyof typeof ANSWER_NOTES;

const ANSWER_NOTE_RE = new RegExp(
  `[ \\t]*\\[(archive)\\]${CITATION_TRAILING}`,
  "g"
);

/**
 * Rewrite both citation shapes with `render`, which receives the source
 * index. An agent citation whose ids don't resolve is dropped — the
 * bracket is noise to a reader who has no matching source card.
 */
function rewriteCitations(
  text: string,
  render: (index: number | string) => string,
  articleIdIndex?: Map<string, number>
): string {
  const out = text.replace(PIPELINE_CITATION_RE, (_match, inner: string) => {
    const rendered = inner.split(/\s*,\s*/).map((n) => render(n.replace(/^Source[ \t]*/, "")));
    return ` ${rendered.join(" ")}`;
  });
  return out.replace(AGENT_CITATION_RE, (_match, inner: string) => {
    const resolved = inner
      .split(/\s*,\s*/)
      .map((id) => articleIdIndex?.get(id))
      .filter((num): num is number => num !== undefined)
      .map(render);
    return resolved.length === 0 ? "" : ` ${resolved.join(" ")}`;
  });
}

/**
 * Citations as markdown links into the turn's own source cards. Anchors
 * are turn-scoped so a citation resolves within its own turn instead of
 * jumping to the first turn in the transcript.
 */
export function linkCitations(
  text: string,
  turnId: string,
  articleIdIndex?: Map<string, number>
): string {
  return rewriteCitations(
    text,
    (n) => `[[${n}]](#ask-source-${turnId}-${n})`,
    articleIdIndex
  )
    .replace(
      ANSWER_NOTE_RE,
      (_match, note: AnswerNote) => ` [${ANSWER_NOTES[note].label}](#ask-note-${note})`
    )
    .replace(CITATION_SPACE_RE, "\u00a0");
}

// A no-break space keeps a citation on the line of the word it cites, so
// a "[2]" never starts a line on its own.
const CITATION_SPACE_RE = / (?=\[\[\d+\]\]\(#ask-source-|\[[^\]]+\]\(#ask-note-)/g;

/** Citations as bare `[N]` — what belongs on the clipboard. */
export function flattenCitations(text: string, articleIdIndex?: Map<string, number>): string {
  return rewriteCitations(text, (n) => `[${n}]`, articleIdIndex).replace(
    ANSWER_NOTE_RE,
    (_match, note: AnswerNote) => ` [${ANSWER_NOTES[note].label}]`
  );
}

const ARTICLE_ID_RE = /\d{4}-\d{2}-\d{2}-\d+/g;

/**
 * Sources numbered in the order the answer first cites them, then the rest
 * in their own order. Chips then count up as the answer streams in, and the
 * list's numbers match them from the first chip to the final frame. An
 * answer cited with [Source N] keeps the list as it came: N is its position.
 */
export function orderSourcesByCitation<T extends { id: string }>(sources: T[], answer: string): T[] {
  const byId = new Map(sources.map((source) => [source.id, source]));
  const ordered: T[] = [];
  const seen = new Set<string>();
  for (const match of answer.matchAll(AGENT_CITATION_RE)) {
    for (const id of match[1].match(ARTICLE_ID_RE) ?? []) {
      const source = byId.get(id);
      if (source && !seen.has(id)) {
        seen.add(id);
        ordered.push(source);
      }
    }
  }
  if (ordered.length === 0) return sources;
  return [...ordered, ...sources.filter((source) => !seen.has(source.id))];
}
