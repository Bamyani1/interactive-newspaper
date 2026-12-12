import type Anthropic from "@anthropic-ai/sdk";

type Effort = NonNullable<Anthropic.OutputConfig["effort"]>;

/**
 * Single source of truth for every model used by the RAG pipeline. Keeping
 * these values together prevents the route, the pipeline, tests, and cost
 * accounting from silently drifting to different model generations.
 */
export const RAG_GENERATION_MODEL = "claude-haiku-5-5";
/** Text chunks and queries that search them. */
export const RAG_EMBEDDING_MODEL = "voyage-context-4";
/** Photos (caption plus pixels) and queries that search them. */
export const RAG_IMAGE_EMBEDDING_MODEL = "voyage-multimodal-3.5";
export const RAG_EMBEDDING_DIMS = 1024;
export const RAG_RERANK_MODEL = "rerank-3";
export const RAG_QUERY_EMBEDDING_INPUT_VERSION = "query-voyage-v1";
export const RAG_TEXT_EMBEDDING_INPUT_VERSION = "article-chunk-voyage-v1";
export const RAG_IMAGE_EMBEDDING_INPUT_VERSION = "article-image-voyage-v1";

/**
 * The answer writer runs on one of these profiles, chosen by
 * RAG_ANSWER_PROFILE and compared on the broad-question eval set.
 */
export const RAG_ANSWER_PROFILES = {
  "sonnet-medium": { model: "claude-sonnet-5-5", effort: "medium" },
  "sonnet-low": { model: "claude-sonnet-5-5", effort: "low" },
  "haiku-high": { model: "claude-haiku-5-5", effort: "high" },
} as const satisfies Record<string, { model: string; effort: Effort }>;
export type RagAnswerProfile = keyof typeof RAG_ANSWER_PROFILES;

export function parseAnswerProfile(value: string | undefined): RagAnswerProfile {
  if (!value) return "sonnet-medium";
  if (value in RAG_ANSWER_PROFILES) return value as RagAnswerProfile;
  throw new Error(
    `RAG_ANSWER_PROFILE must be one of ${Object.keys(RAG_ANSWER_PROFILES).join(", ")}`
  );
}

export const RAG_ANSWER_PROFILE = parseAnswerProfile(process.env.RAG_ANSWER_PROFILE);
const answerProfile = RAG_ANSWER_PROFILES[RAG_ANSWER_PROFILE];
/** The live answer writer. */
export const RAG_ANSWER_MODEL = answerProfile.model;

/** Writes and claim-checks the prepared answers offline, through the Batch API. */
export const RAG_PREPARED_ANSWER_MODEL = "claude-opus-5-5";

export const RAG_MODEL_CONFIG = {
  reformulate: {
    // Planning is short and on the critical path: no thinking.
    model: RAG_GENERATION_MODEL,
    effort: "low" as Effort,
    thinking: { type: "disabled" } as Anthropic.ThinkingConfigParam,
  },
  rerank: {
    // The fallback judge when the dedicated reranker is unavailable. The
    // score budget is sized for the JSON array alone: thinking spent it and
    // left no scores.
    model: RAG_GENERATION_MODEL,
    effort: "low" as Effort,
    thinking: { type: "disabled" } as Anthropic.ThinkingConfigParam,
  },
  followUps: {
    // Runs beside the writer, so it never delays the answer.
    model: RAG_GENERATION_MODEL,
    effort: "low" as Effort,
    thinking: { type: "disabled" } as Anthropic.ThinkingConfigParam,
  },
  answer: {
    model: RAG_ANSWER_MODEL,
    effort: answerProfile.effort as Effort,
  },
  prepared: {
    model: RAG_PREPARED_ANSWER_MODEL,
    effort: "high" as Effort,
  },
  answerCheck: {
    // Checks the written answer after it has streamed: the reader is
    // already reading, so speed matters more than depth.
    model: RAG_GENERATION_MODEL,
    effort: "low" as Effort,
    thinking: { type: "disabled" } as Anthropic.ThinkingConfigParam,
  },
  articleFacts: {
    // Reads every article once, offline, through the Batch API.
    model: RAG_GENERATION_MODEL,
    effort: "medium" as Effort,
  },
} as const;

/**
 * Bump when retrieval inputs, ranking behavior, or answer semantics change.
 * It deliberately participates in in-memory cache keys. Ask's readiness check
 * requires the served build's pipeline_version to equal this, so a bump ships
 * with a new build (`--create`, `--reuse` keeps it cheap) and `--switch`;
 * a bump alone drops Ask to keyword-only search.
 */
export const RAG_PIPELINE_VERSION = "rag-v4-voyage";
