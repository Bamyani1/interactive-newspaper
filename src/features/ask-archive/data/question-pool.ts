// Deterministic day-of-year rotation for archive research prompts.
//
// The prompt metadata lets the UI explain *how* a question uses the archive,
// while QUESTION_POOL keeps the simple string API used by deep links and the
// chat submission flow.

export const QUESTION_LENSES = [
  "Big moments",
  "Student voices",
  "Campus life",
  "In the photographs",
] as const;

export type QuestionLens = (typeof QUESTION_LENSES)[number];

export interface ArchiveQuestionPrompt {
  question: string;
  lens: QuestionLens;
}

// Every prompt sits in the 1980s, the one decade the archive holds in full,
// and each has a claim-checked prepared answer, so a first question opens at once.
export const QUESTION_PROMPTS = [
  {
    lens: "Big moments",
    question: "How did OWU celebrate winning the 1988 national basketball championship?",
  },
  {
    lens: "Big moments",
    question: "What did students expect when David Warren became OWU’s president in 1984?",
  },
  {
    lens: "Big moments",
    question: "How did OWU students campaign against apartheid in the 1980s?",
  },
  {
    lens: "Big moments",
    question: "What changed for students when OWU moved to semesters in the 1980s?",
  },
  {
    lens: "Student voices",
    question: "What did students say about Ronald Reagan during his two terms?",
  },
  {
    lens: "Student voices",
    question: "How did students react when Ohio raised the drinking age in the 1980s?",
  },
  {
    lens: "Campus life",
    question: "What did a typical weekend look like for OWU students in the 1980s?",
  },
  {
    lens: "Campus life",
    question: "How did fraternities and sororities shape campus life in the 1980s?",
  },
  {
    lens: "In the photographs",
    question: "Show me photographs from the 1988 national championship season.",
  },
  {
    lens: "In the photographs",
    question: "Find photographs of 1980s campus fashion and explain what students were wearing.",
  },
  {
    lens: "In the photographs",
    question: "Show me photographs of student protests in the 1980s and what they were about.",
  },
  {
    lens: "In the photographs",
    question: "Find photographs of Homecoming in the 1980s.",
  },
] as const satisfies readonly ArchiveQuestionPrompt[];

export const QUESTION_POOL: readonly string[] = QUESTION_PROMPTS.map(({ question }) => question);

const PROMPT_BY_QUESTION = new Map<string, ArchiveQuestionPrompt>(
  QUESTION_PROMPTS.map((prompt) => [prompt.question, prompt])
);

export function getQuestionPrompt(question: string): ArchiveQuestionPrompt | undefined {
  return PROMPT_BY_QUESTION.get(question);
}

// Monotonic day counter — year * 366 + day-of-year — so the index
// keeps advancing across year boundaries instead of resetting.
function dayIndex(date: Date): number {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  return date.getUTCFullYear() * 366 + Math.floor((date.getTime() - start) / 86_400_000);
}

/** Single deterministic question for the given day — drives the homepage teaser. */
export function pickDailyQuestion(date: Date): string {
  return QUESTION_POOL[dayIndex(date) % QUESTION_POOL.length];
}

/**
 * Three daily prompts drawn from three distinct research lenses. Rotating the
 * lens order as well as the prompt keeps the surface fresh without producing
 * three near-identical fact-retrieval questions.
 *
 * Drawing one prompt per lens is also what guarantees the three are distinct,
 * so `exclude` never has to be defended against emptying a lens: each holds
 * at least two prompts and `exclude` can remove at most one.
 */
export function pickSuggestions(date: Date, exclude?: string): string[] {
  const idx = dayIndex(date);
  const lensStart = idx % QUESTION_LENSES.length;

  return [0, 1, 2].map((offset) => {
    const lens = QUESTION_LENSES[(lensStart + offset) % QUESTION_LENSES.length];
    const candidates = QUESTION_PROMPTS.filter(
      (prompt) => prompt.lens === lens && prompt.question !== exclude
    );
    return candidates[(idx + offset * 2) % candidates.length].question;
  });
}
