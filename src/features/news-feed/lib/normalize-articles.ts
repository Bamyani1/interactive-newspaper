import type { Article } from "@/src/types";

export interface RawArticle extends Omit<Article, "imageUrls"> {
  imageUrls?: string[];
  imageUrl?: string;
}

const CATEGORY_LOOKUP: Record<string, Article["category"]> = {
  "campus news": "Campus News",
  "campus-news": "Campus News",
  news: "News",
  "world & nation": "News",
  "world-and-nation": "News",
  sports: "Sports",
  features: "Campus News",
  opinion: "Opinion",
  "arts & entertainment": "Arts & Entertainment",
  "arts-and-entertainment": "Arts & Entertainment",
  arts: "Arts & Entertainment",
  photography: "Arts & Entertainment",
};

const normalizeText = (value: unknown): string => (typeof value === "string" ? value : "");

const normalizeCategory = (value: unknown): Article["category"] => {
  if (typeof value !== "string") return "Campus News";
  return CATEGORY_LOOKUP[value.trim().toLowerCase()] ?? "Campus News";
};

const normalizeId = (
  value: unknown,
  editionDate: string,
  page: number | undefined,
  index: number
): string => {
  if (typeof value === "string" && value.trim().length > 0) {
    return value;
  }
  return `${editionDate}-article-${page ?? 0}-${index}`;
};

export function normalizeArticles(rawArticles: RawArticle[], editionDate: string): Article[] {
  return pickLead(dropDuplicates(normalizeRows(rawArticles, editionDate)));
}

function normalizeRows(rawArticles: RawArticle[], editionDate: string): Article[] {
  return rawArticles.map((a, index) => {
    const normalizedFullText = normalizeText(a.fullText);
    const page = typeof a.page === "number" ? a.page : 1;
    const imageUrls = Array.isArray(a.imageUrls)
      ? a.imageUrls.map((u) => normalizeText(u)).filter(Boolean)
      : a.imageUrl && normalizeText(a.imageUrl)
        ? [normalizeText(a.imageUrl)]
        : [];

    const headline =
      normalizeText(a.headline) ||
      (imageUrls.length > 0 && !normalizedFullText ? "" : "Untitled Article");

    return {
      id: normalizeId(a.id, editionDate, page, index),
      date: editionDate,
      category: normalizeCategory(a.category),
      headline,
      summary: normalizeText(a.summary),
      fullText: normalizedFullText,
      imageUrls,
      byline: normalizeText(a.byline) || undefined,
      writerPosition: normalizeText(a.writerPosition) || undefined,
      imageCaption: normalizeText(a.imageCaption) || undefined,
      imageCaptions: Array.isArray(a.imageCaptions)
        ? a.imageCaptions.map((c: string | null) => (c ? normalizeText(c) : null))
        : [],
      page,
      isFeatured: Boolean(a.isFeatured),
      isHero: Boolean(a.isHero),
    };
  });
}

// ── Display rules for scanned editions ──────────────────────────────
// The OCR often flags a photo caption as the lead story, and prints some
// captions twice (page 1 and inside). Both rules were dry-run over all 367
// editions before shipping.

const STOP_WORDS = new Set(
  "will be the a an of to in and for with on at by is are was were has have had that which who as from or but not it its their his her this these those would could should can may might must shall do does did been being into over than then if so".split(
    " "
  )
);

const plainText = (html: string): string =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const words = (text: string): string[] => text.split(/\s+/).filter(Boolean);

/** "Step Show a Success," or "...the first of": the headline was cut off. */
function endsMidSentence(headline: string): boolean {
  const text = headline.trim().replace(/["'”’)]+$/, "");
  if (/[,;:\-–—]$/.test(text)) return true;
  const last = words(text.replace(/[.!?]+$/, "")).pop() ?? "";
  return STOP_WORDS.has(last.toLowerCase().replace(/[^a-z']/g, "")) && !/[.!?]$/.test(text);
}

/** "ECSTATIC FANS hoist freshman..." or "(left)": a photo caption's opening. */
function looksLikeCaption(headline: string): boolean {
  const tokens = words(headline);
  const isCaps = (t: string) =>
    /^[A-Z][A-Z.'’-]*[,.]?$/.test(t) && t.replace(/[^A-Z]/g, "").length >= 2;
  let n = 0;
  while (n < tokens.length && isCaps(tokens[n])) n++;
  if (n >= 2 && n < tokens.length) return true;
  return (
    /\b(left|right|center|foreground|background)\b\s*[,)]/i.test(headline) ||
    /\(\s*(left|right|center)/i.test(headline)
  );
}

/** A headed piece of 400+ characters, not a caption, letter or fragment. */
function readsAsPiece(article: Article): boolean {
  const headline = article.headline.trim();
  if (!headline || headline === "Untitled Article") return false;
  if (looksLikeCaption(headline) || endsMidSentence(headline)) return false;
  const body = plainText(article.fullText);
  if (body.length < 400) return false;
  if (/^(dear|to the editor)\b/i.test(body) || /^[a-z]/.test(body)) return false;
  return !/\(\s*(left|right|center|l to r)\b/i.test(body.slice(0, 160));
}

/** A replacement lead: also not an opinion piece or a caption lead-in ("JOHN SMITH, left, ..."). */
function isLeadStory(article: Article): boolean {
  if (!readsAsPiece(article) || article.category === "Opinion") return false;
  return !/^[A-Z][A-Z'’.-]+( [A-Z][A-Z'’.-]+)+[ ,—-]+[a-z]/.test(
    plainText(article.fullText).slice(0, 80)
  );
}

/** Keep the OCR's lead if it reads as a piece; else the first Top Story that does. */
function pickLead(articles: Article[]): Article[] {
  const hero = articles.find((a) => a.isHero) ?? articles[0];
  if (!hero || readsAsPiece(hero)) return articles;
  const lead = articles.find((a) => a.isFeatured && a.id !== hero.id && isLeadStory(a));
  if (!lead) return articles;
  return articles.map((a) =>
    a.id === lead.id ? { ...a, isHero: true } : a.isHero ? { ...a, isHero: false } : a
  );
}

const bodyKey = (article: Article): string | null => {
  const text = plainText(article.fullText)
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length >= 100 ? text.slice(0, 150) : null;
};

const keepScore = (article: Article): [number, number] => [
  looksLikeCaption(article.headline) || /^pictured\b|\(l to r\)/i.test(article.headline) ? 0 : 1,
  plainText(article.fullText).length,
];

/**
 * Show a story printed twice once: the copy with the better headline, then
 * the longer body, in the earlier copy's place. Its `aliasIds` keep links to
 * the hidden copy working.
 */
function dropDuplicates(articles: Article[]): Article[] {
  const kept: Article[] = [];
  const indexByKey = new Map<string, number>();
  for (const article of articles) {
    const key = bodyKey(article);
    const at = key === null ? undefined : indexByKey.get(key);
    if (key === null || at === undefined) {
      if (key !== null) indexByKey.set(key, kept.length);
      kept.push(article);
      continue;
    }
    const first = kept[at];
    const [a, b] = [keepScore(first), keepScore(article)];
    const keeper = b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]) ? article : first;
    const hidden = keeper === first ? article : first;
    kept[at] = {
      ...keeper,
      isHero: first.isHero || article.isHero,
      isFeatured: first.isFeatured || article.isFeatured,
      aliasIds: [...(keeper.aliasIds ?? []), hidden.id, ...(hidden.aliasIds ?? [])],
    };
  }
  return kept;
}
