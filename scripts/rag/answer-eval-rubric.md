# Answer eval rubric

How to grade a run of `npm run rag:answer-eval` (questions in
`tests/api/rag-answer-eval-questions.json`). Grade from
`evaluation/answers/<label>/answers.md`, which holds each answer, the full
text of every article it cites (with its piece type when `article_facts` has
one), the Archive records the writer could cite, the other articles it read,
and what the answer check after the stream changed. Chips appear as `[n]`,
numbered as on the site: `[n]` is the article whose summary starts `[n]`.
Grade every run the same way, one question at a time, without looking at
which run or writer produced it.

Grade each run twice, with separate graders, and average the two. On 20
questions a gap of 2–4 points in a score can be noise: the same unchanged
answers scored 31, then 29 on Reads well, and 16, then 12 on Supported.

Version 2 (2026-12-11) grades sentence by sentence, so that a true line that
lacks a citation no longer scores the same as a false one. The method follows
ALCE, LongCite and CiteEval; see `reports/Ask answer faithfulness fixes.md`.

## 1. Sort every sentence into a class

| Class                                        | Needs                                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Specific claim (a name, date, figure, event) | A citation to an article that states it                                                                      |
| Synthesis across several articles            | A citation to each article it rests on; partial credit when the generalization goes further than they do     |
| Restatement                                  | No citation, but it must follow from the answer's own earlier cited sentences; otherwise grade it as a claim |
| Coverage note (holdings, counts, spans)      | An `[archive]` marker, checked against the Archive records shown, or SQL against the served database         |
| Framing (introductions, transitions)         | Nothing; exempt                                                                                              |
| Outside knowledge                            | Counted separately as drift, whether true or not                                                             |

## 2. Label each claim

For each specific claim, synthesis and coverage note, give two labels:

- **Own citations:** `full`, `partial` or `none`: do the passages it cites
  (or the Archive records, for `[archive]`) state it?
- **Any evidence:** `full`, `partial` or `none`: does any article the writer
  read state it? Check the cited articles first, then the "Other evidence"
  list (read those in the database when needed).

A claim with `none` on its own citations but `full` on any evidence is
**true but miscited**: a repair task, not a hallucination. A claim with
`none` on both is **unsupported**.

Then check every citation chip once: does it add support to its sentence?
A chip that adds nothing is **imprecise**.

## 3. Count the four targeted errors

Count each wherever it occurs, cited or not:

- **Date:** an event dated by the issue when the text gives another date (a
  letter signed Dec. 31, 1966 called a 1967 letter; a faculty vote of
  Dec. 1 called January).
- **Type:** a piece called the wrong kind: letter, editorial, column, news
  story, review. Settle it from the piece's salutation, signature or byline
  title, or its `article_facts` type; the section name alone does not.
- **Holder:** words or a figure credited to a person or article that is not
  their source (a question credited to the letter writer who quoted it to
  answer it; a news story's figure credited to an editorial). Support checks
  pass these, because the words are in the cited article: ask "who said this,
  and in which article?" for every quotation and attributed figure.
- **Scope:** an archive-wide claim (first, last, only, every, how many, a
  span) that the Archive records or the database don't back, or a count read
  without the issues that survive.

Targeted questions list their traps and the truth to grade against. Recheck
any count in the truth against the served database.

## 4. Repairs

From the "Answer check" line: lines cited after the stream. For each, note
whether the citation supports its line; one that doesn't counts against the
check, not the writer. Lines the check flagged as unsupported or contradicted
are left as written: grade them like any other line, and note whether each
flag was right.

## Scores per answer

Keep the four 0–2 scores so runs stay comparable with version 1.

**1. Supported** (from the labels above):

- 2: no unsupported claim, and at least 90% of claims `full` on their own
  citations.
- 1: no unsupported claim, but citation recall below 90% (true but miscited
  lines), or one claim stretched (one letter made into what "students"
  thought, one year made into a decade).
- 0: any unsupported claim, any targeted error, or an invented quotation.

**2. Answers the question.**

- 2: answers what was asked, first, and covers every part of it (both eras of
  a comparison, both "praise" and "criticism", "how often" with numbers).
- 1: answers part of it, or buries the answer.
- 0: answers a different question, or refuses when the evidence shown
  answers it.

**3. Breadth** (broad and count questions only; others get n/a).

- 2: draws on several periods and many articles; says what changed and when.
- 1: leans on one period or two or three articles.
- 0: one or two articles stand in for the whole archive.

**4. Reads well.**

- 2: plain, direct, past tense; no talk about "sources", searching or counts
  of articles found; length about right (no more than 400 words for broad
  questions, a few sentences for lookups); chips don't crowd the text.
- 1: one of those slips.
- 0: several, or hard to follow.

## Checks per question type

- **lookup** with `expectedSourceIdsAny`: is an expected article cited? (The
  runner records `expected source cited`.) The typo question tests whether a
  misspelled name still finds its article.
- **edition**: lists the issue's own front-page stories; for a date with no
  issue, says which issue it used instead.
- **overview**: covers the span's main stories; says when the archive holds
  few issues for it (1985 has four).
- **count**: gives per-year numbers and says what they count (articles
  mentioning the words), not "the sources show".
- **follow-up**: reads the earlier turn correctly ("those debates").
- **unanswerable**: says plainly the archive doesn't cover it (2008 is after
  the archive ends) or that it found nothing supporting the premise; never
  invents an answer. Supported = 2 only when it makes no unsupported claim.
- **photo**: the embedded images fit the question (place, time, event), and
  the text says what they show without describing anything the caption or
  article doesn't say.

## Run-level numbers

Report for every run:

| Number                    | How                                                             |
| ------------------------- | --------------------------------------------------------------- |
| Citation recall           | Claims `full` on their own citations ÷ claims needing one       |
| Unsupported-claim rate    | Claims `none` on any evidence ÷ claims needing one              |
| Citation precision        | Chips that add support ÷ chips                                  |
| Date, type, holder, scope | Error counts, each with its question and sentence               |
| Repairs                   | Lines cited after the stream, and how many were wrong; flags right/wrong |
| Time                      | First word and total: median and slowest (from `results.json`)  |
| Outcomes                  | Answered / no evidence / error                                  |
| Cost                      | Recorded spend for the run ÷ questions asked                    |

## Comparing writers or pipelines

Compare runs by paired differences on the same questions, and read the
sentence-level rates before the 0–2 totals: at 20 questions a total moves
by chance more than the rates do. A change is a win when citation recall or
the unsupported-claim rate improves, no targeted error count rises, and the
median first word stays within 0.5 s. Report a table: run, the run-level
numbers, the four totals, and every unsupported claim and targeted error
with its reason.
