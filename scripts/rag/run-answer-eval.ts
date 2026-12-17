/**
 * Answer eval: asks every question in tests/api/rag-answer-eval-questions.json
 * of a running Ask server, the way the page does (streaming), and records what
 * a reader would see and how long it took. Grading is done separately against
 * scripts/rag/answer-eval-rubric.md, from the files this writes.
 *
 *   npm run rag:answer-eval -- --yes --label new-sonnet-medium
 *   npm run rag:answer-eval -- --yes --label old --base http://localhost:3001
 *   npm run rag:answer-eval -- --yes --label x --only broad-cost,count-parking
 *
 * Writes evaluation/answers/<label>/results.json and answers.md (each answer
 * with the full text of every article it cites, read from DATABASE_URL), and
 * prints the spend the server recorded for the run when DATABASE_URL is the
 * database that server writes to.
 *
 * Costs real money: about 7-10 cents for a broad question, 3-4 cents for a
 * narrow one. Never starts a server; point it at one already running.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { flattenCitations, orderSourcesByCitation } from "@/src/features/ask-archive/lib/citations";
import { ensureLocalShim } from "../db/lib/local-shim.mjs";
import { loadLocalEnv } from "../lib/local-env";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const QUESTIONS_PATH = path.resolve(scriptDir, "../../tests/api/rag-answer-eval-questions.json");

interface EvalQuestion {
  id: string;
  type: string;
  question: string;
  followUpOf?: string;
  expectedSourceIdsAny?: string[];
  /** The errors a targeted question is built to catch: date, type, holder, scope. */
  targets?: string[];
  /** What a correct answer says, read from the database; for the grader. */
  truth?: string;
}

interface AnswerReviewMeta {
  flags?: Array<{ kind: string; sentence: string; detail?: string }>;
  cited?: number;
  unsupported?: number;
  contradicted?: number;
  checkMs?: number;
  archiveRecords?: string[];
}

interface SourceRow {
  id: string;
  headline: string;
  editionDate: string;
}

interface Row {
  id: string;
  type: string;
  question: string;
  targets?: string[];
  truth?: string;
  httpStatus?: number;
  outcome?: string;
  errorKind?: string;
  errorMessage?: string;
  stages: Record<string, number>;
  stageDetails: Record<string, string>;
  firstDeltaMs?: number;
  totalMs: number;
  answer?: string;
  confidence?: string;
  citations: SourceRow[];
  evidence: SourceRow[];
  sources: SourceRow[];
  followUps: string[];
  meta?: Record<string, unknown>;
  sessionId?: string;
  expectedFound?: boolean;
}

function parseArgs(argv: string[]) {
  const args = {
    yes: false,
    label: "",
    base: "http://localhost:3000",
    only: [] as string[],
    pace: 3000,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--yes") args.yes = true;
    else if (flag === "--label") args.label = argv[++i] ?? "";
    else if (flag === "--base") args.base = (argv[++i] ?? "").replace(/\/$/, "");
    else if (flag === "--only") args.only = (argv[++i] ?? "").split(",").filter(Boolean);
    else if (flag === "--pace") args.pace = Number(argv[++i]);
    else throw new Error(`Unknown flag ${flag}`);
  }
  if (!args.yes) throw new Error("--yes is required (this spends API money).");
  if (!/^[\w.-]+$/.test(args.label))
    throw new Error("--label is required (letters, digits, - . _).");
  return args;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function sourceRows(value: unknown): SourceRow[] {
  if (!Array.isArray(value)) return [];
  return value.map((s: Record<string, unknown>) => ({
    id: String(s.articleId ?? s.id ?? ""),
    headline: String(s.headline ?? ""),
    editionDate: String(s.editionDate ?? ""),
  }));
}

async function ask(base: string, q: EvalQuestion, sessionId?: string): Promise<Row> {
  const started = Date.now();
  const row: Row = {
    id: q.id,
    type: q.type,
    question: q.question,
    ...(q.targets ? { targets: q.targets } : {}),
    ...(q.truth ? { truth: q.truth } : {}),
    stages: {},
    stageDetails: {},
    totalMs: 0,
    citations: [],
    evidence: [],
    sources: [],
    followUps: [],
  };
  const res = await fetch(`${base}/api/ask?stream=1`, {
    method: "POST",
    // marks these questions as automated in the site's usage log
    headers: { "Content-Type": "application/json", "x-transcript-automation": "1" },
    body: JSON.stringify({ question: q.question, ...(sessionId ? { sessionId } : {}) }),
  });
  row.httpStatus = res.status;
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    row.outcome = "http_error";
    row.errorKind = String(body?.kind ?? "");
    row.errorMessage = String(body?.message ?? "");
    row.totalMs = Date.now() - started;
    return row;
  }
  const reader = res.body.getReader();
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
      const event = JSON.parse(line.slice(6)) as Record<string, unknown> & { type: string };
      if (event.type === "stage") {
        row.stages[String(event.name)] = Number(event.elapsedMs);
        if (event.detail) row.stageDetails[String(event.name)] = String(event.detail);
      } else if (event.type === "metadata") {
        row.evidence = sourceRows(event.sourceArticles);
      } else if (event.type === "delta") {
        row.firstDeltaMs ??= Date.now() - started;
      } else if (event.type === "done") {
        row.outcome = String(event.outcome ?? "answered");
        row.answer = String(event.answer ?? "");
        row.confidence = String(event.confidence ?? "");
        row.citations = sourceRows(event.citations);
        row.sources = sourceRows(event.sourceArticles);
        row.followUps = (event.followUpQuestions as string[] | undefined) ?? [];
        row.meta = event.meta as Record<string, unknown>;
        row.sessionId = String(event.sessionId ?? "");
      } else if (event.type === "error") {
        row.outcome = "error";
        row.errorKind = String(event.kind ?? "");
        row.errorMessage = String(event.message ?? "");
      }
    }
  }
  row.totalMs = Date.now() - started;
  row.outcome ??= "no_terminal_frame";
  if (q.expectedSourceIdsAny) {
    const cited = new Set(row.citations.map((c) => c.id));
    row.expectedFound = q.expectedSourceIdsAny.some((id) => cited.has(id));
  }
  return row;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  loadLocalEnv(path.resolve(scriptDir, "../../.env.local"));
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error("DATABASE_URL is required to read the cited articles.");
  await ensureLocalShim(databaseUrl);
  const { createSql } = await import("@/src/lib/sql");
  const sql = createSql(databaseUrl);

  const set = JSON.parse(readFileSync(QUESTIONS_PATH, "utf8")) as { questions: EvalQuestion[] };
  const wanted = args.only.length > 0 ? new Set(args.only) : null;
  const questions = set.questions.filter((q) => !wanted || wanted.has(q.id));
  const spendBefore = await spendToday(sql);

  const rows: Row[] = [];
  for (const q of questions) {
    const parent = q.followUpOf ? rows.find((r) => r.id === q.followUpOf) : undefined;
    if (q.followUpOf && !parent?.sessionId) {
      console.log(`skip ${q.id}: its first question was not asked or failed`);
      continue;
    }
    const row = await ask(args.base, q, parent?.sessionId);
    rows.push(row);
    const review = row.meta?.answerReview as AnswerReviewMeta | undefined;
    console.log(
      `${q.id.padEnd(26)} ${String(row.outcome).padEnd(12)} first word ${String(row.firstDeltaMs ?? "-").padStart(6)}ms  total ${String(row.totalMs).padStart(6)}ms  cites ${row.citations.length}  ${row.confidence ?? ""}` +
        (review
          ? `  check +${review.cited ?? 0} cited, ${review.unsupported ?? 0} unsupported, ${review.contradicted ?? 0} contradicted, ${review.flags?.length ?? 0} flags`
          : "")
    );
    await sleep(args.pace);
  }
  const spendAfter = await spendToday(sql);

  const dir = path.resolve(scriptDir, "../../evaluation/answers", args.label);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "results.json"),
    JSON.stringify(
      {
        label: args.label,
        base: args.base,
        ranAt: new Date().toISOString(),
        spend: { spendBefore, spendAfter },
        rows,
      },
      null,
      2
    )
  );
  writeFileSync(path.join(dir, "answers.md"), await renderAnswers(sql, args.label, rows));

  const firsts = rows.map((r) => r.firstDeltaMs).filter((v): v is number => v !== undefined);
  const totals = rows.map((r) => r.totalMs);
  const reviews = rows
    .map((r) => r.meta?.answerReview as AnswerReviewMeta | undefined)
    .filter((r): r is AnswerReviewMeta => Boolean(r));
  const sum = (pick: (r: AnswerReviewMeta) => number | undefined) =>
    reviews.reduce((total, r) => total + (pick(r) ?? 0), 0);
  console.log(
    `\nfirst word: median ${median(firsts)}ms · total: median ${median(totals)}ms · ` +
      `answered ${rows.filter((r) => r.outcome === "answered").length}/${rows.length}`
  );
  console.log(
    `answer check: ${sum((r) => r.cited)} lines cited; flagged ${sum((r) => r.unsupported)} unsupported, ` +
      `${sum((r) => r.contradicted)} contradicted, ${sum((r) => r.flags?.length)} flags in all; ` +
      `median ${median(reviews.map((r) => r.checkMs ?? 0))}ms after the stream`
  );
  if (spendBefore !== null && spendAfter !== null) {
    console.log(
      `recorded spend: $${(spendAfter - spendBefore).toFixed(4)} (scopes on ${databaseUrl.includes("localhost") ? "the local" : "this"} database)`
    );
  }
  console.log(`wrote ${dir}`);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function spendToday(sql: {
  query: (text: string, params?: unknown[]) => Promise<unknown[]>;
}) {
  try {
    const rows = (await sql.query(
      "SELECT COALESCE(SUM(spent_usd), 0)::float AS spent FROM ai_spend_by_scope WHERE day = (now() AT TIME ZONE 'UTC')::date"
    )) as Array<{ spent: number }>;
    return Number(rows[0]?.spent ?? 0);
  } catch {
    return null;
  }
}

/** Every answer with the articles it cites, for grading against the rubric. */
async function renderAnswers(
  sql: { query: (text: string, params?: unknown[]) => Promise<unknown[]> },
  label: string,
  rows: Row[]
): Promise<string> {
  const ids = [...new Set(rows.flatMap((r) => r.citations.map((c) => c.id)))];
  const articles = ids.length
    ? ((await sql.query(
        "SELECT id, edition_date, headline, body_plain FROM articles WHERE id = ANY($1::text[])",
        [ids]
      )) as Array<{ id: string; edition_date: string; headline: string; body_plain: string }>)
    : [];
  const byId = new Map(articles.map((a) => [a.id, a]));
  // Piece types, for grading type errors; the table may not exist yet.
  const types = ids.length
    ? ((await sql
        .query(
          "SELECT article_id, piece_type, piece_type_source, piece_type_confidence FROM article_facts WHERE article_id = ANY($1::text[])",
          [ids]
        )
        .catch(() => [])) as Array<{
        article_id: string;
        piece_type: string | null;
        piece_type_source: string | null;
        piece_type_confidence: number | null;
      }>)
    : [];
  const typeOf = new Map(
    types
      .filter((t) => t.piece_type)
      .map((t) => [
        t.article_id,
        `${t.piece_type} (${t.piece_type_source}${t.piece_type_confidence !== null ? ` ${t.piece_type_confidence}` : ""})`,
      ])
  );
  const out = [`# Answer eval: ${label}`, ""];
  for (const row of rows) {
    out.push(`## ${row.id} (${row.type})`, "", `**Q:** ${row.question}`, "");
    if (row.targets?.length) out.push(`**Traps:** ${row.targets.join(", ")}`, "");
    if (row.truth) out.push(`**Truth:** ${row.truth}`, "");
    out.push(
      `outcome ${row.outcome} · confidence ${row.confidence ?? "-"} · first word ${row.firstDeltaMs ?? "-"}ms · total ${row.totalMs}ms · evidence ${row.evidence.length} · cited ${row.citations.length}` +
        (row.expectedFound === undefined ? "" : ` · expected source cited: ${row.expectedFound}`),
      ""
    );
    if (row.errorMessage) out.push(`**Error:** ${row.errorKind} — ${row.errorMessage}`, "");
    // Chips as the site shows them: [n] is the n-th source, numbered in the
    // order the answer first cites them.
    const numbered = orderSourcesByCitation(row.sources, row.answer ?? "");
    const number = new Map(numbered.map((source, i) => [source.id, i + 1]));
    if (row.answer) out.push("**A:**", "", flattenCitations(row.answer, number), "");
    if (row.followUps.length) out.push(`**Follow-ups:** ${row.followUps.join(" | ")}`, "");
    const review = row.meta?.answerReview as AnswerReviewMeta | undefined;
    if (review) {
      out.push(
        `**Answer check:** ${review.cited ?? 0} cited; flagged ${review.unsupported ?? 0} unsupported, ${review.contradicted ?? 0} contradicted; ${review.checkMs ?? "-"}ms`,
        ""
      );
      for (const flag of review.flags ?? []) {
        out.push(`- flag ${flag.kind}${flag.detail ? ` (${flag.detail})` : ""}: ${flag.sentence}`);
      }
      if (review.flags?.length) out.push("");
      if (review.archiveRecords?.length) {
        out.push(
          "<details><summary>Archive records the writer could cite</summary>",
          "",
          ...review.archiveRecords.map((line) => `- ${line}`),
          "",
          "</details>",
          ""
        );
      }
    }
    const cited = new Set(row.citations.map((c) => c.id));
    const uncitedEvidence = row.evidence.filter((e) => !cited.has(e.id));
    if (uncitedEvidence.length) {
      out.push(
        `**Other evidence the writer read (for faithfulness):** ${uncitedEvidence.map((e) => `${e.id} ${e.headline}`).join(" · ")}`,
        ""
      );
    }
    for (const citation of row.citations) {
      const article = byId.get(citation.id);
      const type = typeOf.get(citation.id);
      out.push(
        `<details><summary>${number.has(citation.id) ? `[${number.get(citation.id)}] ` : ""}${citation.id} — ${citation.editionDate} — ${citation.headline}${type ? ` — ${type}` : ""}</summary>`,
        "",
        article?.body_plain ?? "(not in this database)",
        "",
        "</details>",
        ""
      );
    }
  }
  return out.join("\n");
}

const entryPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entryPath === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
