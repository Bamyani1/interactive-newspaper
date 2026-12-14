"use client";

/**
 * A Transcript story read on the map: it takes the building card's place and
 * leaves the map where it was. Not modal, like the card.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { editionHref, markExplicitEditionNavigation } from "@/shared/navigation/editionNavigation";
import { formatStoryDate, type StoryRef } from "@/features/campus-map/lib/stories";
import styles from "./StoryReader.module.css";

interface EditionArticle {
  id: string;
  headline: string;
  byline: string | null;
  fullText: string | null;
  category: string;
  imageUrls?: string[];
  imageCaptions?: (string | null)[];
}

export interface StoryReaderProps {
  story: StoryRef | null;
  onClose: () => void;
  /** where the back button returns to */
  backLabel?: string;
}

/** Article bodies come as HTML ("<p>…</p>") or plain text with blank lines. */
export function paragraphsFrom(text: string | null | undefined): string[] {
  if (!text) return [];
  if (/<p[\s>]/i.test(text)) {
    const doc = new DOMParser().parseFromString(`<div>${text}</div>`, "text/html");
    const paras = Array.from(doc.querySelectorAll("p"))
      .map((p) => p.textContent?.trim() ?? "")
      .filter((p) => p.length > 0);
    if (paras.length > 0) return paras;
  }
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

// editions already fetched, by date, so reopening a story is instant
const editionCache = new Map<string, EditionArticle[]>();

export function StoryReader({
  story,
  onClose,
  backLabel = "Back to the building",
}: StoryReaderProps) {
  // the last edition that arrived and the last that failed; both only
  // trigger a render, the articles themselves live in the cache
  const [, setLoadedDate] = useState<string | null>(null);
  const [failedDate, setFailedDate] = useState<string | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  // fetch the story's edition unless it is already here
  useEffect(() => {
    if (!story || editionCache.has(story.editionDate)) return undefined;
    const date = story.editionDate;
    let cancelled = false;
    fetch(`/api/editions/${date}`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<{ articles: EditionArticle[] }>;
      })
      .then((data) => {
        editionCache.set(date, data.articles);
        if (cancelled) return;
        setFailedDate(null);
        setLoadedDate(date);
      })
      .catch(() => {
        if (!cancelled) setFailedDate(date);
      });
    return () => {
      cancelled = true;
    };
  }, [story]);

  const articles = story ? editionCache.get(story.editionDate) : undefined;
  const article = (story && articles?.find((a) => a.id === story.articleId)) ?? null;
  const loading = !!story && !articles && failedDate !== story.editionDate;
  const error = !story
    ? null
    : articles
      ? article
        ? null
        : "This story is no longer in its edition."
      : failedDate === story.editionDate
        ? "This story could not be loaded. Try again in a moment."
        : null;

  // focus moves into the reader, and back to the story's link when it closes
  useEffect(() => {
    if (!story) return undefined;
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    backRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      const target = returnFocusRef.current;
      requestAnimationFrame(() => target?.focus());
    };
  }, [story, onClose]);

  if (!story) return null;

  const paragraphs = paragraphsFrom(article?.fullText);
  const photos = (article?.imageUrls ?? []).map((src, i) => ({
    src,
    caption: article?.imageCaptions?.[i] ?? null,
  }));

  return (
    <article className={styles.reader} aria-labelledby="story-reader-title">
      <button ref={backRef} type="button" className={styles.back} onClick={onClose}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M12.5 4.5 7 10l5.5 5.5" />
        </svg>
        {backLabel}
      </button>

      <div key={story.articleId} className={styles.scroll}>
        <p className={styles.meta}>
          {formatStoryDate(story.editionDate)}
          {article?.category ? ` · ${article.category}` : ""}
        </p>
        <h2 id="story-reader-title" className={styles.headline}>
          {article?.headline || story.headline}
        </h2>
        {article?.byline && <p className={styles.byline}>{article.byline}</p>}

        {photos.map((photo) => (
          <figure key={photo.src} className={styles.photo}>
            {/* eslint-disable-next-line @next/next/no-img-element -- archive scans of any size, served as-is */}
            <img src={photo.src} alt={photo.caption ?? ""} loading="lazy" />
            {photo.caption && <figcaption>{photo.caption}</figcaption>}
          </figure>
        ))}

        <div className={styles.body} aria-busy={loading}>
          {loading ? (
            <p className={styles.status} role="status">
              Loading the story…
            </p>
          ) : error ? (
            <p className={styles.status} role="alert">
              {error}
            </p>
          ) : paragraphs.length > 0 ? (
            paragraphs.map((p, i) => <p key={i}>{p}</p>)
          ) : article ? (
            <p className={styles.status}>This story has no text, only its photos.</p>
          ) : null}
        </div>

        <Link
          className={styles.editionLink}
          href={editionHref(story.editionDate, story.articleId)}
          onClick={(e) => {
            if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
              markExplicitEditionNavigation(story.editionDate);
            }
          }}
        >
          Open full edition
        </Link>
      </div>
    </article>
  );
}
