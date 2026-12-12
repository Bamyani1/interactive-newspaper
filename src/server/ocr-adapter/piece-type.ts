/**
 * What kind of piece an OCR article is, from rules that are certain: a
 * letter opens with its salutation, a column's byline says so. Pieces the
 * rules can't place are left to the model pass in
 * scripts/rag/build-article-facts.ts.
 */

import type { OcrArticle } from "@/src/types";

export type PieceType = "letter" | "editorial" | "column" | "news" | "review" | "other";

export interface RulePieceType {
  pieceType: PieceType;
  /** The words in the piece that settle it, verbatim. */
  evidence: string;
  /** A letter's salutation, verbatim ("Editor, the Transcript:"). */
  salutation?: string;
}

/** "Editor, the Transcript:", "To the Editor:", "Dear Sir:" and the like, alone on the first line. */
const SALUTATION_RE =
  /^(?:(?:dear\s+|to\s+(?:the\s+)?)?editor\b[\s,:;]*(?:the\s+(?:ohio\s+wesleyan\s+)?transcript)?|dear\s+(?:sirs?|madam))[\s,:;]*$/i;

/** The same salutations run into the letter's first sentence ("Dear Sir: I want to…"). */
const INLINE_SALUTATION_RE =
  /^((?:dear\s+(?:sirs?|madam|editor)|to\s+the\s+editor|editor,\s+the\s+(?:ohio\s+wesleyan\s+)?transcript)\s*[:,;])\s+\S/i;

/** The letter salutation that opens a body, verbatim, or null. */
export function letterSalutation(body: string | null | undefined): string | null {
  const firstLine = (body ?? "").trimStart().split("\n", 1)[0]?.trim() ?? "";
  if (firstLine.length > 0 && firstLine.length <= 60 && SALUTATION_RE.test(firstLine)) {
    return firstLine;
  }
  return INLINE_SALUTATION_RE.exec(firstLine)?.[1] ?? null;
}

/** The piece type the rules are sure of, or null when only a reader could tell. */
export function rulePieceType(article: OcrArticle): RulePieceType | null {
  const salutation = letterSalutation(article.body);
  if (salutation) return { pieceType: "letter", evidence: salutation, salutation };
  const position = article.writer_position === "null" ? "" : (article.writer_position ?? "");
  if (/\bcolumnist\b/i.test(position)) return { pieceType: "column", evidence: position };
  const author = (article.author === "null" ? "" : (article.author ?? "")).trim();
  if (/^(?:by\s+)?(?:the\s+)?editorial(?:\s+board)?$/i.test(author)) {
    return { pieceType: "editorial", evidence: author };
  }
  return null;
}
