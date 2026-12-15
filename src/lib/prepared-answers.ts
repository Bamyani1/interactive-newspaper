/**
 * Prepared answers: the landing page's suggested questions, answered offline
 * (scripts/rag/build-prepared-answers.ts) by a stronger writer and a claim
 * check, then served at once to a reader who asks one word for word.
 */

import { createSql } from "@/src/lib/sql";
import { runWithDbTimeout } from "@/src/lib/db-timeout";
import { getRagRetrievalConfig } from "@/src/lib/rag-index-config";
import { loadServingPointer } from "@/src/lib/rag-serving-pointer";
import { cleanByline } from "@/src/lib/byline";
import type { AskResponse, Citation } from "@/src/types";

const LOOKUP_TIMEOUT_MS = 1_000;

export interface PreparedAnswer {
  question: string;
  answer: string;
  citations: Citation[];
  sourceArticles: AskResponse["sourceArticles"];
  followUps: string[];
  confidence: AskResponse["confidence"];
  mode: AskResponse["mode"];
  model: string;
  indexBuildId: string;
}

/** Case, spacing, curly quotes, dashes and closing punctuation don't make a different question. */
export function preparedQuestionKey(question: string): string {
  return question
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.?!\s]+$/, "");
}

let sql: ReturnType<typeof createSql> | null = null;

/**
 * The prepared answer for this question on the served index build, or null:
 * none written, the table not migrated yet, or the read slower than a second.
 * A prepared answer is never worth an error.
 */
export async function findPreparedAnswer(
  question: string,
  options: { signal?: AbortSignal; requestId?: string } = {}
): Promise<PreparedAnswer | null> {
  try {
    return await runWithDbTimeout(
      "findPreparedAnswer",
      async (signal) => {
        await loadServingPointer();
        const indexBuildId = getRagRetrievalConfig().activeIndexBuildId;
        sql ??= createSql(process.env.DATABASE_URL!);
        const rows = (await sql.query(
          `SELECT question, answer, citations, source_articles, follow_ups, confidence, mode, model
             FROM prepared_answers
            WHERE question_key = $1 AND index_build_id = $2`,
          [preparedQuestionKey(question), indexBuildId],
          { fetchOptions: { signal } }
        )) as Array<{
          question: string;
          answer: string;
          citations: Citation[];
          source_articles: AskResponse["sourceArticles"];
          follow_ups: string[];
          confidence: AskResponse["confidence"];
          mode: AskResponse["mode"];
          model: string;
        }>;
        const row = rows[0];
        if (!row) return null;
        return {
          question: row.question,
          answer: row.answer,
          citations: row.citations,
          sourceArticles: row.source_articles.map((s) => ({ ...s, byline: cleanByline(s.byline) })),
          followUps: row.follow_ups,
          confidence: row.confidence,
          mode: row.mode,
          model: row.model,
          indexBuildId,
        };
      },
      LOOKUP_TIMEOUT_MS,
      options.signal
    );
  } catch (err) {
    console.warn(
      JSON.stringify({
        level: "warn",
        route: "/api/ask",
        requestId: options.requestId,
        stage: "prepared",
        msg: "prepared answer lookup failed; answering live",
        err: err instanceof Error ? err.message : String(err),
      })
    );
    return null;
  }
}

/** Splits a prepared answer into short runs of words so it streams like a live one. */
export function preparedAnswerChunks(answer: string, size = 40): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const word of answer.match(/\S+\s*|\s+/g) ?? [answer]) {
    if (current && current.length + word.length > size) {
      chunks.push(current);
      current = "";
    }
    current += word;
  }
  if (current) chunks.push(current);
  return chunks;
}
