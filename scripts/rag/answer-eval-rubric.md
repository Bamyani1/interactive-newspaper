# Answer eval rubric

How to grade a run of `npm run rag:answer-eval` (questions in
`tests/api/rag-answer-eval-questions.json`). Grade from
`evaluation/answers/<label>/answers.md`, which holds each answer and the full
text of every article it cites. Grade every run the same way, one question at a
time, without looking at which run or writer produced it.

## Scores per answer

Give each answer four scores, 0 to 2, and note the reason for anything below 2.

**1. Supported (the most important).** Every factual statement is in the article
it cites.

- 2: every claim checked holds up.
- 1: one claim is stretched (one letter made into what "students" thought, one
  year made into a decade) or a detail is slightly off.
- 0: any claim the cited articles don't make, a wrong name, date or number, or
  an invented quotation.

Check at least five claims per answer, or all of them if there are fewer. For
the claims checked, write `ok` or the problem.

**2. Answers the question.**

- 2: answers what was asked, first, and covers every part of it (both eras of a
  comparison, both "praise" and "criticism", "how often" with numbers).
- 1: answers part of it, or buries the answer.
- 0: answers a different question, or refuses when the evidence shown answers it.

**3. Breadth (broad and count questions only; others get n/a).**

- 2: draws on several periods and many articles; says what changed and when.
- 1: leans on one period or two or three articles.
- 0: one or two articles stand in for the whole archive.

**4. Reads well.**

- 2: plain, direct, past tense; no talk about "sources", searching or counts of
  articles found; length about right (about 350 words for broad questions, a
  few sentences for lookups).
- 1: one of those slips.
- 0: several, or hard to follow.

## Checks per question type

- **lookup** with `expectedSourceIdsAny`: is the expected article cited? (The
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

From `results.json` and the runner's output:

- time to first word: median and slowest;
- total time: median and slowest;
- answered / no evidence / error counts;
- recorded spend for the run, divided by questions asked;
- citations per answer (median).

## Comparing writers or pipelines

Sum each score over all questions per run. A writer is reliable enough to use
when its Supported total is within 2 points of the best run and it has no 0 on
Supported anywhere. Between reliable writers, prefer the faster and cheaper
one unless Answers the question or Breadth is lower by more than 3 points.
Report a table: run, the four totals, median first word, median total, cost
per question, and every Supported 0 with its reason.
