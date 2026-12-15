import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { queryEditionByDate } from "@/src/lib/db";
import { GOLD_DATE, loadGoldEdition, type GoldEditionData } from "@/src/lib/gold-edition";
import { normalizeArticles } from "@/features/news-feed/lib/normalize-articles";
import { EDITION_ARTICLE_PARAM } from "@/shared/navigation/editionNavigation";
import { EditionDateClient } from "./EditionDateClient";

// Rendered dynamically so middleware can stamp a per-request CSP nonce
// (see middleware.ts). Nonce-based CSP disables static prerendering/ISR, so the
// former `generateStaticParams` + `revalidate: false` no longer apply; invalid
// dates are still rejected via the notFound() checks below.
export const dynamic = "force-dynamic";

type EditionData = GoldEditionData;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface EditionPageProps {
  params: Promise<{ date: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params }: EditionPageProps): Promise<Metadata> {
  const { date } = await params;
  if (!DATE_RE.test(date)) return {};
  // Pin formatting to UTC so build-host TZ never shifts the calendar day.
  const formatted = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(date + "T12:00:00Z"));
  return {
    title: `${formatted} — The Transcript Archive`,
    description: `OWU's student newspaper for ${formatted}.`,
  };
}

async function loadEdition(date: string): Promise<EditionData | null> {
  const result = await queryEditionByDate(date);
  if (result) {
    return {
      articles: normalizeArticles(result.articles, date),
      ads: result.ads,
      publicationInfo: result.edition.publicationInfo,
    };
  }
  if (date === GOLD_DATE) {
    return loadGoldEdition();
  }
  return null;
}

export default async function EditionDatePage({ params, searchParams }: EditionPageProps) {
  const { date } = await params;
  const requested = (await searchParams)?.[EDITION_ARTICLE_PARAM];

  if (!DATE_RE.test(date)) {
    notFound();
  }

  const data = await loadEdition(date);
  if (!data) {
    notFound();
  }

  // ?article=<id> (from the map and the Ask reader) opens that article
  const focusArticle =
    typeof requested === "string"
      ? data.articles.find((a) => a.id === requested || a.aliasIds?.includes(requested))
      : undefined;

  return (
    <EditionDateClient
      currentDate={date}
      focusArticleId={focusArticle?.id}
      articles={data.articles}
      ads={data.ads}
      publicationInfo={data.publicationInfo}
    />
  );
}
