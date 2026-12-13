/**
 * Article facts
 *
 * What Ask's writer and answer checks know about an article beyond its text:
 * its kind (letter, editorial, column…), a letter's salutation, the dates in
 * the text with what each one dates, who is quoted and how the author treats
 * each quotation, and its key figures. Rows come from
 * scripts/rag/build-article-facts.ts (table article_facts); this module reads
 * them, checks a model's extraction against the text, and resolves the
 * month-and-day dates in any article against its issue date.
 */

import { runWithDbTimeout } from "@/src/lib/db-timeout";
import { createSql } from "@/src/lib/sql";

let sql: ReturnType<typeof createSql> | null = null;

/** The source id of the Archive records search result the writer may cite. */
export const ARCHIVE_RECORDS_SOURCE = "archive-records";

export type PieceType = "letter" | "editorial" | "column" | "news" | "review" | "other";
export const PIECE_TYPES: readonly PieceType[] = [
  "letter",
  "editorial",
  "column",
  "news",
  "review",
  "other",
];

export type DateRole = "signed" | "dateline" | "event" | "reference";
export type QuoteStance = "reports" | "endorses" | "rebuts";

export interface FactDate {
  /** As printed ("Dec. 31"). */
  text: string;
  /** YYYY-MM-DD, YYYY-MM or YYYY. */
  date: string;
  role: DateRole;
}

export interface FactQuote {
  /** Verbatim, at most QUOTE_CHARS. */
  text: string;
  speaker: string;
  /** How the article's author treats the quotation. */
  stance: QuoteStance;
}

export interface FactFigure {
  value: string;
  about: string;
  sentence: string;
}

export interface ArticleFacts {
  pieceType: PieceType | null;
  pieceTypeSource: "rule" | "model" | null;
  pieceTypeConfidence: number | null;
  pieceTypeEvidence: string | null;
  salutation: string | null;
  dates: FactDate[];
  quotes: FactQuote[];
  figures: FactFigure[];
}

/** A model's piece type below this is not shown to the writer: a wrong label is worse than none. */
export const PIECE_TYPE_MIN_CONFIDENCE = 0.8;
const FACTS_TIMEOUT_MS = 1_500;
const QUOTE_CHARS = 200;
const MAX_DATES = 12;
const MAX_QUOTES = 12;
const MAX_FIGURES = 10;

/** The piece type the writer may rely on, or null. */
export function trustedPieceType(facts: ArticleFacts | undefined): PieceType | null {
  if (!facts?.pieceType) return null;
  if (facts.pieceTypeSource === "rule") return facts.pieceType;
  return (facts.pieceTypeConfidence ?? 0) >= PIECE_TYPE_MIN_CONFIDENCE ? facts.pieceType : null;
}

export const PIECE_TYPE_LABELS: Record<PieceType, string> = {
  letter: "Letter to the editor",
  editorial: "Editorial",
  column: "Column",
  news: "News story",
  review: "Review",
  other: "Other",
};

// ─── Reading ─────────────────────────────────────────────────────

interface FactsRow {
  article_id: string;
  piece_type: string | null;
  piece_type_source: string | null;
  piece_type_confidence: number | null;
  piece_type_evidence: string | null;
  salutation: string | null;
  dates: unknown;
  quotes: unknown;
  figures: unknown;
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function factsFromRow(row: FactsRow): ArticleFacts {
  const pieceType = PIECE_TYPES.includes(row.piece_type as PieceType)
    ? (row.piece_type as PieceType)
    : null;
  return {
    pieceType,
    pieceTypeSource:
      row.piece_type_source === "rule" || row.piece_type_source === "model"
        ? row.piece_type_source
        : null,
    pieceTypeConfidence:
      row.piece_type_confidence === null ? null : Number(row.piece_type_confidence),
    pieceTypeEvidence: row.piece_type_evidence,
    salutation: row.salutation,
    dates: asArray<FactDate>(row.dates),
    quotes: asArray<FactQuote>(row.quotes),
    figures: asArray<FactFigure>(row.figures),
  };
}

/**
 * Facts for these articles, skipping rows read from a body that has since
 * changed. Never fails the request: no table, a timeout or an error all mean
 * no facts.
 */
export async function fetchArticleFacts(
  ids: string[],
  options: { signal?: AbortSignal; requestId?: string } = {}
): Promise<Map<string, ArticleFacts>> {
  if (ids.length === 0) return new Map();
  try {
    const rows = await runWithDbTimeout(
      "fetchArticleFacts",
      async (signal) => {
        sql ??= createSql(process.env.DATABASE_URL!);
        return (await sql.query(
          `SELECT f.article_id, f.piece_type, f.piece_type_source, f.piece_type_confidence,
                  f.piece_type_evidence, f.salutation, f.dates, f.quotes, f.figures
             FROM article_facts f
             JOIN articles a ON a.id = f.article_id
            WHERE f.article_id = ANY($1::text[])
              AND f.body_hash = md5(coalesce(a.body_plain, ''))`,
          [ids],
          { fetchOptions: { signal } }
        )) as FactsRow[];
      },
      FACTS_TIMEOUT_MS,
      options.signal
    );
    return new Map(rows.map((row) => [row.article_id, factsFromRow(row)]));
  } catch (err) {
    console.warn(
      JSON.stringify({
        level: "warn",
        route: "/api/ask",
        requestId: options.requestId,
        stage: "retrieve",
        msg: "article facts unavailable; continuing without them",
        err: err instanceof Error ? err.message : String(err),
      })
    );
    return new Map();
  }
}

// ─── Checking a model's extraction against the text ──────────────

/** Lowercase, straight quotes, one space: the form spans are compared in. */
export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[“”«»„]/g, '"')
    .replace(/[‘’‚]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/-\s*\n\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function str(value: unknown, max = 400): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

const ISO_PARTIAL_RE = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/;
const MONTH_WORD_RE =
  /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b/i;

/** A date cut to the precision its printed words support: "1776" is a year, "Nov. 1948" a month. */
function printedPrecision(text: string, date: string): string {
  if (!MONTH_WORD_RE.test(text)) return date.slice(0, 4);
  const day = /\b\d{1,2}(?:st|nd|rd|th)?\b/.test(text.replace(/\b\d{4}\b/g, ""));
  return day ? date : date.slice(0, 7);
}

/**
 * A model's extraction with everything the text doesn't bear out dropped:
 * dates, quotations and figures must appear in the text as printed, and the
 * piece type's evidence must be the article's own words.
 */
export function validateExtraction(
  raw: unknown,
  article: { headline: string; byline: string | null; body: string; salutation?: string | null }
): Omit<ArticleFacts, "pieceTypeSource" | "salutation"> {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const body = normalizeForMatch(article.body);
  const everything = normalizeForMatch(
    [article.salutation ?? "", article.headline, article.byline ?? "", article.body].join("\n")
  );
  const inBody = (span: string) => span.length > 0 && body.includes(normalizeForMatch(span));

  const pieceType = PIECE_TYPES.includes(data.piece_type as PieceType)
    ? (data.piece_type as PieceType)
    : null;
  const confidence = Number(data.piece_type_confidence);
  const evidence = str(data.piece_type_evidence, 160);

  const dates = asArray<Record<string, unknown>>(data.dates)
    .map((d) => ({ text: str(d.text, 80), date: str(d.date, 10), role: str(d.role, 12) }))
    .filter(
      (d): d is FactDate =>
        inBody(d.text) &&
        ISO_PARTIAL_RE.test(d.date) &&
        ["signed", "dateline", "event", "reference"].includes(d.role)
    )
    .map((d) => ({ ...d, date: printedPrecision(d.text, d.date) }))
    .slice(0, MAX_DATES);

  const quotes = asArray<Record<string, unknown>>(data.quotes)
    .map((q) => ({
      text: str(q.text, QUOTE_CHARS).replace(/^["“'‘]+|["”'’]+$/g, ""),
      speaker: str(q.speaker, 80),
      stance: str(q.stance, 10),
    }))
    .filter(
      (q): q is FactQuote =>
        q.text.length >= 3 &&
        q.speaker.length > 0 &&
        inBody(q.text) &&
        ["reports", "endorses", "rebuts"].includes(q.stance)
    )
    .slice(0, MAX_QUOTES);

  const figures = asArray<Record<string, unknown>>(data.figures)
    .map((f) => ({ value: str(f.value, 40), about: str(f.about, 120), sentence: str(f.sentence) }))
    .filter((f) => inBody(f.value) && /\d/.test(f.value))
    .map((f) => ({ ...f, sentence: inBody(f.sentence) ? f.sentence : "" }))
    .slice(0, MAX_FIGURES);

  return {
    pieceType,
    pieceTypeConfidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : null,
    pieceTypeEvidence: evidence && everything.includes(normalizeForMatch(evidence)) ? evidence : "",
    dates,
    quotes,
    figures,
  };
}

// ─── Dates in the text ───────────────────────────────────────────

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const MONTH_DAY_RE =
  /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4}))?/g;

export interface TextDate {
  /** As printed. */
  text: string;
  /** YYYY-MM-DD: the year as printed, else the occurrence nearest the issue date. */
  date: string;
  /** The year came from the issue date, not the text. */
  yearInferred: boolean;
}

/**
 * Month-and-day dates written in an article, each given a year: the printed
 * one, or else the occurrence nearest the issue date, so "Dec. 31" in a
 * Jan. 10, 1967 issue is Dec. 31, 1966 and "Feb. 3" is Feb. 3, 1967.
 */
export function textDates(body: string, issueDate: string): TextDate[] {
  const issue = Date.parse(`${issueDate}T00:00:00Z`);
  const issueYear = Number(issueDate.slice(0, 4));
  if (!Number.isFinite(issue)) return [];
  const found = new Map<string, TextDate>();
  for (const m of body.matchAll(MONTH_DAY_RE)) {
    const month = MONTHS[m[1].toLowerCase()];
    const day = Number(m[2]);
    if (!month || day < 1 || day > 31) continue;
    const printedYear = m[3] ? Number(m[3]) : null;
    let year = printedYear ?? issueYear;
    if (printedYear === null) {
      const distance = (y: number) => Math.abs(Date.UTC(y, month - 1, day) - issue);
      year = [issueYear - 1, issueYear, issueYear + 1].reduce((best, y) =>
        distance(y) < distance(best) ? y : best
      );
    }
    const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const text = m[0].trim();
    if (!found.has(text)) found.set(text, { text, date, yearInferred: printedYear === null });
  }
  return [...found.values()];
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

// A weekday, unless a month and day follow it ("Wednesday, Jan. 30" is dated
// by textDates); "yesterday"; "last week".
const RELATIVE_DAY_RE =
  /\b(?:(last|this past|next|this coming)\s+)?(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b(?!,?\s+(?:Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)[a-z]*\.?\s+\d)|\b(yesterday|last week)\b/gi;

/** Words that put an event after the issue. */
const UPCOMING_RE =
  /\b(?:will|shall|is to be|are to be|scheduled|plans? to|planned for|to be held|upcoming|tomorrow)\b/i;

export interface RelativeDate {
  /** As printed ("Saturday", "last week"). */
  text: string;
  /** YYYY-MM-DD: the day the words most likely mean, or a week's first day. */
  date: string;
  /** The Friday of "last week": its weekdays, when such events fall. */
  endDate?: string;
}

function daysFrom(time: number, days: number): string {
  return new Date(time + days * 86_400_000).toISOString().slice(0, 10);
}

// A period after these does not end a sentence ("8 p.m. Friday", "Dr. Smith").
const NOT_SENTENCE_END_RE =
  /(?:\b[a-z]\.[a-z]|\b[A-Z]|\b(?:Dr|Mr|Mrs|Ms|St|Prof|Rev|Gen|Col|Lt|Sgt|Capt|Jr|Sr|Inc|Co|No|vs|Mt|Ave|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec))$/;

/** Where the sentence holding this index starts and stops. */
function sentenceAt(body: string, index: number): { start: number; stop: number } {
  const ends = [...body.matchAll(/[.!?]["”’)]*\s+|\n/g)]
    .filter(
      (m) =>
        m[0] === "\n" || !NOT_SENTENCE_END_RE.test(body.slice(Math.max(0, m.index - 6), m.index))
    )
    .map((m) => m.index + m[0].length);
  const start = Math.max(0, ...ends.filter((end) => end <= index));
  const stop = ends.find((end) => end > index) ?? body.length;
  return { start, stop };
}

/** Verbs that put a day before the issue ("Saturday they downed Wheaton", "said Monday"). */
const PAST_RE =
  /\b(?:was|were|had|did|said|told|met|held|went|came|made|gave|took|spoke|won|lost|beat|began|ran|saw|left|got|broke|brought|fell|rose|found|wrote|sent|spent|built|bought|caught|taught|fought|felt|kept|led|paid|sold|stood|struck|threw|drew|drove|chose|became|heard|knew|grew|flew|shot|sang|rang|fled|swore|tore|woke|\w{3,}ed)\b/i;

/**
 * Whether the words around a day say it was past or coming: a coming word
 * just before it ("will meet Tuesday") wins, then a past verb near it ("said
 * in an interview Wednesday that he will leave" is past), then a coming word
 * anywhere in the sentence. Otherwise neither, and the day gets no date.
 */
function dayTense(body: string, index: number, length: number): "past" | "coming" | null {
  const { start, stop } = sentenceAt(body, index);
  const words = (text: string) => text.split(/\s+/).filter(Boolean);
  const before = words(body.slice(start, index)).slice(-6).join(" ");
  const after = words(body.slice(index + length, stop))
    .slice(0, 6)
    .join(" ");
  if (UPCOMING_RE.test(before)) return "coming";
  if (PAST_RE.test(`${before} ${after}`)) return "past";
  return UPCOMING_RE.test(body.slice(start, stop)) ? "coming" : null;
}

// Weekdays that name something else ("Good Friday", "Saturday Night Live")
// or a habit ("every Monday", "Monday through Friday").
const NAMED_DAY_BEFORE_RE =
  /(?:\b(?:good|ash|black|super|holy|maundy|easter|palm|every|each|alternate)|(?:sun|mon|tues|wednes|thurs|fri|satur)day\s+(?:through|thru|to|[-–]))\s*$/i;
const NAMED_DAY_AFTER_RE =
  /^(?:'s)?\s*(?:night live|evening post|school|times|magazine|through|thru|to\s+(?:sun|mon|tues|wednes|thurs|fri|satur)day|[-–]\s*(?:sun|mon|tues|wednes|thurs|fri|satur)day)\b/i;

/** Every mention of a day named from the issue, in order, each resolved on its own. */
function relativeMentions(body: string, issueDate: string): (RelativeDate & { index: number })[] {
  const issue = Date.parse(`${issueDate}T00:00:00Z`);
  if (!Number.isFinite(issue)) return [];
  const issueDay = new Date(issue).getUTCDay();
  const mentions: (RelativeDate & { index: number })[] = [];
  for (const m of body.matchAll(RELATIVE_DAY_RE)) {
    const text = m[0].trim();
    const index = (m.index ?? 0) + m[0].indexOf(text);
    const word = m[3]?.toLowerCase();
    if (word === "yesterday") {
      mentions.push({ text, index, date: daysFrom(issue, -1) });
      continue;
    }
    if (word === "last week") {
      const monday = -((issueDay + 6) % 7);
      mentions.push({
        text,
        index,
        date: daysFrom(issue, monday - 7),
        endDate: daysFrom(issue, monday - 3),
      });
      continue;
    }
    if (
      !m[1] &&
      (NAMED_DAY_BEFORE_RE.test(body.slice(Math.max(0, index - 24), index)) ||
        NAMED_DAY_AFTER_RE.test(body.slice(index + text.length, index + text.length + 20)))
    ) {
      continue;
    }
    const day = WEEKDAYS.indexOf(m[2].toLowerCase());
    const modifier = m[1]?.toLowerCase();
    // With no modifier the tense decides, and a day it leaves open gets no date.
    const tense = modifier ? null : dayTense(body, index, text.length);
    if (!modifier && !tense) continue;
    const upcoming = modifier
      ? modifier === "next" || modifier === "this coming"
      : tense === "coming";
    const ahead = (day - issueDay + 7) % 7;
    const back = (issueDay - day + 7) % 7 || 7;
    const offset = upcoming ? (modifier ? ahead || 7 : ahead) : -back;
    mentions.push({ text, index, date: daysFrom(issue, offset) });
  }
  return mentions;
}

/**
 * Days an article names from its issue ("Saturday", "last week",
 * "yesterday"), resolved against the issue date: a past weekday is the last
 * one before the issue, an upcoming one ("will meet Tuesday") the next. A
 * guess from the wording, so the writer reads each as "likely". One per
 * wording, the first mention's.
 */
export function relativeDates(body: string, issueDate: string): RelativeDate[] {
  const found = new Map<string, RelativeDate>();
  for (const { index: _index, ...mention } of relativeMentions(body, issueDate)) {
    const key = mention.text.toLowerCase();
    if (!found.has(key)) found.set(key, mention);
  }
  return [...found.values()];
}

const SHORT_MONTHS = [
  "Jan.",
  "Feb.",
  "March",
  "April",
  "May",
  "June",
  "July",
  "Aug.",
  "Sept.",
  "Oct.",
  "Nov.",
  "Dec.",
];

/** "Jan. 21, 1985", or a span: "Jan. 21–27, 1985", "Sept. 25–Oct. 1, 1972". */
function shortDate(date: string, endDate?: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const start = `${SHORT_MONTHS[m - 1]} ${d}`;
  if (!endDate) return `${start}, ${y}`;
  const [y2, m2, d2] = endDate.split("-").map(Number);
  if (y2 !== y) return `${start}, ${y}–${SHORT_MONTHS[m2 - 1]} ${d2}, ${y2}`;
  return `${start}–${m2 === m ? "" : `${SHORT_MONTHS[m2 - 1]} `}${d2}, ${y}`;
}

const LAST_PERIOD_RE = /\blast\s+(term|semester|quarter|fall|spring|summer|month)\b/gi;
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "last term", "last spring", "last month" as a season or month, when the issue settles it. */
function lastPeriod(word: string, issueDate: string): string | null {
  const year = Number(issueDate.slice(0, 4));
  const month = Number(issueDate.slice(5, 7));
  switch (word.toLowerCase()) {
    case "term":
    case "semester":
    case "quarter":
      if (month === 1) return `fall ${year - 1}`;
      if (month === 9 || month === 10) return `spring ${year}`;
      return null;
    case "fall":
      return `fall ${year - 1}`;
    case "spring":
      return `spring ${month >= 6 ? year : year - 1}`;
    case "summer":
      return `summer ${month >= 9 ? year : year - 1}`;
    case "month":
      return month === 1 ? `December ${year - 1}` : `${MONTH_NAMES[month - 2]} ${year}`;
    default:
      return null;
  }
}

/** A date the archive works out for words in the text, shown in brackets after them. */
export interface DateNote {
  /** Where the words end in the text. */
  end: number;
  /** "Jan. 21–27, 1985", "fall 1968", "1966". */
  label: string;
}

/**
 * When the words of an article that count from its issue happened: days
 * ("Saturday's", "last week"), periods ("last term", "last spring") and the
 * year of a month and day that fall in another year ("Dec. 31" in a January
 * issue). Each mention gets its own note, so the writer reads the date where
 * it reads the fact.
 */
export function dateNotes(body: string, issueDate: string): DateNote[] {
  const issueYear = issueDate.slice(0, 4);
  const notes: DateNote[] = [];
  for (const m of relativeMentions(body, issueDate)) {
    const possessive = body.slice(m.index + m.text.length).match(/^['’]s\b/)?.[0] ?? "";
    notes.push({
      end: m.index + m.text.length + possessive.length,
      label: shortDate(m.date, m.endDate),
    });
  }
  for (const m of body.matchAll(LAST_PERIOD_RE)) {
    const label = lastPeriod(m[1], issueDate);
    if (label) notes.push({ end: (m.index ?? 0) + m[0].length, label });
  }
  const otherYear = new Map(
    textDates(body, issueDate)
      .filter((d) => d.yearInferred && d.date.slice(0, 4) !== issueYear)
      .map((d) => [d.text, d.date.slice(0, 4)])
  );
  for (const m of body.matchAll(MONTH_DAY_RE)) {
    const year = otherYear.get(m[0].trim());
    if (year) notes.push({ end: (m.index ?? 0) + m[0].trim().length, label: year });
  }
  return notes.sort((a, b) => a.end - b.end);
}

/** The text with each date note in brackets after its words: "last week [Jan. 21–27, 1985]". */
export function withDateNotes(body: string, issueDate: string): string {
  let out = "";
  let at = 0;
  for (const note of dateNotes(body, issueDate)) {
    if (note.end < at) continue;
    out += `${body.slice(at, note.end)} [${note.label}]`;
    at = note.end;
  }
  return out + body.slice(at);
}
