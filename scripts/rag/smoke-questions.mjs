#!/usr/bin/env node
/**
 * Post every landing prompt at a running /api/ask and report what came
 * back — the answer to "do all the questions actually work?".
 *
 * This is the check the unit suite cannot make: it needs the real index,
 * the real model, and the real retrieval config. A prompt that returns a
 * canned "I don't have enough information" in 400ms looks identical to a
 * healthy pipeline from inside a test double.
 *
 *   npm run rag:smoke                      # every prompt in the pool
 *   npm run rag:smoke -- --limit 5         # first 5, for a quick look
 *   npm run rag:smoke -- --json            # machine-readable
 *   npm run rag:smoke -- --base http://localhost:3001
 *   npm run rag:smoke -- --pace 8000       # ms between requests (default 6500)
 *
 * Exit codes: 0 all rows healthy · 1 at least one row failed a criterion
 * · 2 the run could not be made at all.
 *
 * Costs real money: about 7-10 cents for a broad question and 3-4 cents for
 * a narrow one, nothing for a prepared answer. It never starts a server;
 * point it at one you already have. The server stores each answer as a
 * conversation turn, as it would for a reader.
 */

import { QUESTION_POOL } from "../../src/features/ask-archive/data/question-pool.ts";

// The three that returned nothing when this audit started. They are the
// regression cases: each needs semantic retrieval, and each returned a
// canned refusal while the vector leg was dark.
const REGRESSION_QUESTIONS = [
  "Find photographs of campus spaces that look very different today",
  "What did students worry about most in the 1970s?",
  "Show how campus fashion changed from the 1950s to the 1990s.",
];

const HEALTHY_METHODS = new Set(["hybrid", "vector"]);

// Prompts the archive genuinely cannot answer, listed by name. Empty on
// purpose: every landing prompt is meant to be answerable. The route labels
// any zero-citation answer "no_evidence", so exempting that outcome
// wholesale let a canned refusal pass as healthy — the exact failure this
// script exists to catch.
const EXPECTED_NO_EVIDENCE = new Set([]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The pool and the regression list overlap, and a trailing period was
 * enough for a Set to keep both copies — so one prompt was asked twice.
 */
function uniqueQuestions(questions) {
  const seen = new Set();
  return questions.filter((question) => {
    const key = question
      .trim()
      .toLowerCase()
      .replace(/[.?!\s]+$/, "");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * /api/ask allows 10 requests a minute per IP (middleware.ts), in dev too,
 * and a 429 row reads as a broken pipeline. Space request starts out, and
 * retry one rate-limit refusal after the wait the server asked for. A
 * budget refusal is not retried: it holds until the day rolls over.
 */
function makeAsker(args) {
  let lastStart = 0;
  const pace = async () => {
    const wait = lastStart + args.pace - Date.now();
    if (wait > 0) await sleep(wait);
    lastStart = Date.now();
  };
  return async (question, sessionId) => {
    await pace();
    const row = await askOnce(args.base, question, sessionId);
    if (row.httpStatus !== 429 || row.errorKind === "budget") return row;
    await sleep(Math.min(60_000, (row.retryAfterSec || 30) * 1000));
    await pace();
    return askOnce(args.base, question, sessionId);
  };
}

function parseArgs(argv) {
  const args = {
    base: "http://localhost:3000",
    limit: Infinity,
    json: false,
    followUps: true,
    pace: 6500,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") args.json = true;
    else if (arg === "--no-follow-ups") args.followUps = false;
    else if (arg === "--base") args.base = argv[++i];
    else if (arg === "--limit") args.limit = Number(argv[++i]);
    else if (arg === "--pace") args.pace = Number(argv[++i]);
    else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  if (!Number.isFinite(args.limit) && args.limit !== Infinity) {
    console.error("--limit must be a number");
    process.exit(2);
  }
  if (!Number.isFinite(args.pace) || args.pace < 0) {
    console.error("--pace must be a non-negative number of milliseconds");
    process.exit(2);
  }
  return args;
}

/**
 * Consume one SSE answer, keeping the stage timings on the way past.
 * `elapsedMs` is measured server-side from the start of the request, so
 * the differences between consecutive stages are the stage durations.
 */
async function askOnce(base, question, sessionId) {
  const startedAt = Date.now();
  const response = await fetch(`${base}/api/ask?stream=1`, {
    method: "POST",
    // marks these questions as automated in the site's usage log
    headers: { "Content-Type": "application/json", "x-transcript-automation": "1" },
    body: JSON.stringify({ question, ...(sessionId ? { sessionId } : {}) }),
  });

  if (!response.ok || !response.body) {
    // Say *why*. A run that trips the daily budget returns twenty
    // identical 60ms rows, and "http_error" alone sends the reader
    // looking at retrieval instead of at the spend counter.
    const body = await response.json().catch(() => null);
    return {
      question,
      outcome: "http_error",
      httpStatus: response.status,
      errorKind: body?.kind,
      errorMessage: body?.message ?? body?.error,
      retryAfterSec: Number(response.headers.get("retry-after")) || body?.retryAfterSec,
      totalMs: Date.now() - startedAt,
    };
  }

  const row = {
    question,
    stages: {},
    firstDeltaMs: null,
    citations: 0,
    answerChars: 0,
    outcome: null,
  };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      const line = frame.split("\n").find((l) => l.startsWith("data: "));
      if (!line) continue;
      let event;
      try {
        event = JSON.parse(line.slice(6));
      } catch {
        continue;
      }
      if (event.type === "stage") {
        row.stages[event.name] = event.elapsedMs;
      } else if (event.type === "metadata") {
        row.mode = event.mode;
        row.requestId = event.requestId;
        row.sources = event.sourceArticles?.length ?? 0;
        row.method = event.meta?.method;
        row.articlesSearched = event.meta?.articlesSearched;
        row.retrievalTimeMs = event.meta?.retrievalTimeMs;
        row.retrievalTarget = event.meta?.retrievalTarget;
        row.indexBuildId = event.meta?.indexBuildId;
        row.rerankDegraded = event.meta?.rerankDegraded;
        row.reformulationDegraded = event.meta?.reformulationDegraded;
        row.questionType = event.meta?.questionType;
      } else if (event.type === "delta") {
        if (row.firstDeltaMs === null) row.firstDeltaMs = Date.now() - startedAt;
        row.answerChars += event.text.length;
      } else if (event.type === "done") {
        row.citations = event.citations?.length ?? 0;
        row.confidence = event.confidence;
        row.answerChars = event.answer?.length ?? row.answerChars;
        row.answerText = event.answer ?? "";
        row.outcome = event.outcome ?? "answered";
        row.method ??= event.meta?.method;
        row.prepared = event.meta?.preparedAnswer === true;
        row.serverTotalMs = event.meta?.totalTimeMs;
      } else if (event.type === "error") {
        row.outcome = "error";
        row.errorKind = event.kind;
        row.errorStage = event.stage;
      }
    }
  }

  row.totalMs = Date.now() - startedAt;
  row.outcome ??= "no_terminal_frame";
  row.path = row.prepared ? "prepared" : (row.questionType ?? "live");
  return row;
}

/**
 * A row is healthy when it cited something, and — when it searched — when
 * the vector leg contributed. A prepared answer, an issue read page by page
 * and a front-page overview search nothing, so they report no method.
 */
function judge(row) {
  const problems = [];
  if (row.outcome === "http_error") {
    problems.push(`HTTP ${row.httpStatus}${row.errorKind ? ` (${row.errorKind})` : ""}`);
  }
  else if (row.outcome === "error") problems.push(`error:${row.errorKind ?? "unknown"}`);
  else if (row.outcome === "no_terminal_frame") problems.push("stream ended without done");
  else {
    const searched = !row.prepared && row.method !== "none";
    if (searched && !HEALTHY_METHODS.has(row.method)) {
      problems.push(`method=${row.method ?? "none"}`);
    }
    if (row.citations === 0 && !EXPECTED_NO_EVIDENCE.has(row.question)) {
      problems.push(row.outcome === "no_evidence" ? "refused (no evidence)" : "no citations");
    }
  }
  if (row.rerankDegraded) problems.push("rerank degraded");
  if (row.reformulationDegraded) problems.push("reformulation degraded");
  return problems;
}

function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

const STAGES = ["reformulate", "retrieve", "rerank", "generate"];

/**
 * Each stage mark is when that step started (server-side ms from the start
 * of the request), so a stage lasts until the next mark, and the last one
 * until the server's total.
 */
function stageDurations(row) {
  const marks = STAGES.filter((name) => row.stages?.[name] !== undefined);
  const out = {};
  marks.forEach((name, i) => {
    const end = i + 1 < marks.length ? row.stages[marks[i + 1]] : row.serverTotalMs;
    if (end !== undefined) out[name] = end - row.stages[name];
  });
  return out;
}

function pad(value, width) {
  return String(value ?? "").padEnd(width);
}

function printTable(rows) {
  console.log(
    `\n${pad("QUESTION", 52)} ${pad("PATH", 9)} ${pad("METHOD", 8)} ${pad("FOUND", 7)} ${pad("CITES", 6)} ${pad("CONF", 7)} ${pad("OUTCOME", 12)} ${pad("TOTAL", 8)}`
  );
  console.log("-".repeat(120));
  for (const row of rows) {
    const question = row.question.length > 50 ? `${row.question.slice(0, 49)}…` : row.question;
    console.log(
      `${pad(question, 52)} ${pad(row.path, 9)} ${pad(row.method ?? "—", 8)} ${pad(row.articlesSearched ?? "-", 7)} ${pad(row.citations, 6)} ${pad(row.confidence, 7)} ${pad(row.outcome, 12)} ${pad(
        `${row.totalMs}ms`,
        8
      )}`
    );
  }
}

function printLatency(rows) {
  const names = STAGES;
  const durations = rows.map(stageDurations);
  console.log(`\n${pad("STAGE", 22)} ${pad("p50", 10)} ${pad("p95", 10)} ${pad("n", 5)}`);
  console.log("-".repeat(50));
  for (const name of names) {
    const values = durations.map((d) => d[name]).filter((v) => v !== undefined);
    if (values.length === 0) continue;
    console.log(
      `${pad(name, 22)} ${pad(`${percentile(values, 50)}ms`, 10)} ${pad(`${percentile(values, 95)}ms`, 10)} ${pad(values.length, 5)}`
    );
  }
  const firstDeltas = rows.map((r) => r.firstDeltaMs).filter((v) => v !== null && v !== undefined);
  const totals = rows.map((r) => r.totalMs).filter(Boolean);
  console.log(
    `${pad("time to first word", 22)} ${pad(`${percentile(firstDeltas, 50)}ms`, 10)} ${pad(`${percentile(firstDeltas, 95)}ms`, 10)} ${pad(firstDeltas.length, 5)}`
  );
  console.log(
    `${pad("total", 22)} ${pad(`${percentile(totals, 50)}ms`, 10)} ${pad(`${percentile(totals, 95)}ms`, 10)} ${pad(totals.length, 5)}`
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const questions = uniqueQuestions([...QUESTION_POOL, ...REGRESSION_QUESTIONS]).slice(
    0,
    args.limit
  );
  const ask = makeAsker(args);

  try {
    const probe = await fetch(`${args.base}/api/ask`, { method: "OPTIONS" });
    void probe;
  } catch {
    console.error(`No server answering at ${args.base}. Start one with \`npm run dev\`.`);
    process.exit(2);
  }

  const rows = [];
  for (const question of questions) {
    const row = await ask(question);
    row.problems = judge(row);
    rows.push(row);
    if (row.errorKind === "budget") {
      console.error(
        `\nDaily AI budget reached — every remaining question would return the same 429.\n` +
          `Raise RAG_DAILY_BUDGET_USD for the run, or continue tomorrow. Stopping here.`
      );
      break;
    }
    if (!args.json) {
      const status = row.problems.length === 0 ? "ok  " : "FAIL";
      console.log(`${status} ${row.totalMs}ms  ${question}`);
      if (row.problems.length > 0) console.log(`      ${row.problems.join(", ")}`);
    }
  }

  // One multi-turn pair: a follow-up must inherit the first question's
  // subject, which is the whole point of server-side recall.
  let followUp = null;
  if (args.followUps && questions.length > 0) {
    const sessionId = `smoke-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    // A pair the archive can actually answer. An opener it has to refuse
    // proves nothing about recall — the follow-up then has no subject to
    // inherit, and the check reads as a failure of memory rather than of
    // coverage.
    const first = await ask(
      "What arguments did students make for and against the Vietnam War?",
      sessionId
    );
    const second = await ask("Which of those arguments came up most often?", sessionId);
    followUp = {
      sessionId,
      first: { outcome: first.outcome, citations: first.citations },
      second: { outcome: second.outcome, citations: second.citations },
      // "Which of those" has no subject without the first turn, so the
      // answer must still be about the war. Counting any answer passed a
      // cited reply about something else, which is what lost context looks
      // like.
      carriedContext:
        second.outcome === "answered" && /vietnam|war|draft/i.test(second.answerText ?? ""),
    };
    if (!args.json) {
      console.log(
        `\nfollow-up context: ${followUp.carriedContext ? "carried" : "NOT CARRIED"} ` +
          `(opener ${first.outcome}, follow-up ${second.outcome}, ${second.citations} citations)`
      );
    }
  }

  const failed = rows.filter((row) => row.problems.length > 0);

  if (args.json) {
    console.log(JSON.stringify({ rows, followUp, failed: failed.length }, null, 2));
  } else {
    printTable(rows);
    printLatency(rows);
    console.log(
      `\n${rows.length - failed.length}/${rows.length} healthy` +
        (failed.length > 0 ? `; ${failed.length} need attention` : "")
    );
  }

  const lostContext = followUp !== null && !followUp.carriedContext;
  process.exit(failed.length > 0 || lostContext ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
