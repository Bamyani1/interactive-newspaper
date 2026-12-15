"use client";

/**
 * DetailPlacard
 *
 * A paper label for the selected building, beside the map. Not modal: the map
 * stays usable while it is open.
 */

import { useEffect, useCallback, useRef } from "react";
import Image from "next/image";
import {
  formatStoryDate,
  type BuildingPhoto,
  type BuildingStory,
  type StoryRef,
} from "@/features/campus-map/lib/stories";
import type { FactSource } from "@/features/campus-map/lib/buildings";
import styles from "./DetailPlacard.module.css";

export interface LocationDetails {
  id: string;
  name: string;
  shortName?: string;
  yearBuilt?: number;
  yearAcquired?: number;
  /** Year it closed or came down, if it no longer stands */
  yearGone?: number;
  shortDescription?: string;
  longDescription?: string;
  tags?: string[];
  sources?: FactSource[];
  /** A line under the year, e.g. that it was built after the map was drawn */
  note?: string;
}

/** The year the slider is on, and what the paper printed about the place that year */
export interface YearFocus {
  year: string;
  n: number;
  stories: StoryRef[];
}

export interface DetailPlacardProps {
  /** Location data to display */
  location: LocationDetails | null;
  /** Whether the placard is visible */
  isOpen: boolean;
  /** Called when placard should close */
  onClose: () => void;
  /** Transcript stories picked for this building */
  stories?: BuildingStory[];
  /** A Transcript photo of the building */
  photo?: BuildingPhoto | null;
  /** Every other archive photo of the place, oldest first */
  photos?: BuildingPhoto[];
  /** When the year slider is open */
  yearFocus?: YearFocus | null;
  /** Called when a story, or the photo's story, is chosen */
  onOpenStory?: (story: StoryRef) => void;
  /** Called when the reader follows the link to ask the archive */
  onAsk?: (id: string) => void;
}

/** The question the card's Ask link puts to the archive */
export function askQuestion(name: string): string {
  return `What did The Transcript report about ${name} over the years?`;
}

export function DetailPlacard({
  location,
  isOpen,
  onClose,
  stories = [],
  photo = null,
  photos = [],
  yearFocus = null,
  onOpenStory,
  onAsk,
}: DetailPlacardProps) {
  // the strip leaves out the photo already shown at the top
  const strip = photo ? photos.filter((p) => p.src !== photo.src) : photos;
  const placardRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // focus moves into the card when it opens, and back to what opened it (a
  // building, the search) when it closes; it used to stay on the building,
  // then fall to the page once the card had slid away
  useEffect(() => {
    if (!isOpen) return undefined;
    const opener = document.activeElement;
    const placard = placardRef.current;
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      // unless the reader has already put the focus somewhere else
      const active = document.activeElement;
      const lost = !active || active === document.body || placard?.contains(active);
      const canFocus = opener instanceof HTMLElement || opener instanceof SVGElement;
      if (lost && canFocus && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [isOpen]);

  // Handle Escape key to close
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        onClose();
      }
    },
    [isOpen, onClose]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  // Handle backdrop click
  const handleBackdropClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget) {
        onClose();
      }
    },
    [onClose]
  );

  return (
    <div
      className={`${styles.backdrop} ${isOpen ? styles.open : ""}`}
      onClick={handleBackdropClick}
      aria-hidden={!isOpen}
    >
      <aside
        ref={placardRef}
        className={`${styles.placard} ${isOpen ? styles.open : ""}`}
        role="dialog"
        aria-modal="false"
        aria-labelledby="placard-title"
      >
        {/* Close button */}
        <button
          ref={closeRef}
          className={styles.closeButton}
          onClick={onClose}
          aria-label="Close detail view"
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M5 5l10 10M15 5 5 15" />
          </svg>
        </button>

        {/* Content - only render if location exists */}
        {location && (
          <div key={location.id} className={styles.content}>
            <header className={styles.header}>
              <div className={styles.nameRibbon}>
                <h2 id="placard-title" className={styles.title}>
                  {location.name}
                </h2>
              </div>
              {(location.yearBuilt || location.yearAcquired || location.yearGone) && (
                <p className={styles.year}>
                  {location.yearBuilt && <span>Built {location.yearBuilt}</span>}
                  {location.yearAcquired && location.yearAcquired !== location.yearBuilt && (
                    <span className={styles.acquired}>Acquired {location.yearAcquired}</span>
                  )}
                  {location.yearGone && <span>Torn down {location.yearGone}</span>}
                </p>
              )}
              {location.note && <p className={styles.note}>{location.note}</p>}
            </header>

            {yearFocus && (
              <section className={styles.yearFocus} aria-labelledby="placard-year">
                <h3 id="placard-year" className={styles.yearTitle}>
                  In {yearFocus.year}
                </h3>
                <p className={styles.yearCount}>
                  {yearFocus.n === 0
                    ? "The archive's papers from this year don't name it."
                    : `Named in ${yearFocus.n} ${yearFocus.n === 1 ? "story" : "stories"} that year.`}
                </p>
                {yearFocus.stories.length > 0 && (
                  <ul className={styles.yearList}>
                    {yearFocus.stories.map((s) => (
                      <li key={s.articleId}>
                        <button
                          type="button"
                          className={styles.yearStory}
                          onClick={() => onOpenStory?.(s)}
                        >
                          <span>{s.headline}</span>
                          <span className={styles.storyDate}>{formatStoryDate(s.editionDate)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {photo && (
              <figure className={styles.photo}>
                <button
                  type="button"
                  className={styles.photoButton}
                  onClick={() => onOpenStory?.(photo)}
                  aria-label={`Open the story with this photo: ${photo.headline}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- archive scans of any size, served as-is */}
                  <img src={photo.src} alt={photo.caption} />
                </button>
                <figcaption className={styles.photoCaption}>
                  {photo.caption} <span>The Transcript, {formatStoryDate(photo.editionDate)}</span>
                </figcaption>
              </figure>
            )}

            {/* Description */}
            <div className={styles.description}>
              {location.shortDescription && (
                <p className={styles.shortDesc}>{location.shortDescription}</p>
              )}
              {location.longDescription && (
                <p className={styles.longDesc}>{location.longDescription}</p>
              )}
            </div>

            {location.sources && location.sources.length > 0 && (
              <p className={styles.sources}>
                Sources:{" "}
                {location.sources.map((src, i) => (
                  <span key={src.label}>
                    {i > 0 && "; "}
                    {src.story ? (
                      <button
                        type="button"
                        className={styles.sourceLink}
                        onClick={() => src.story && onOpenStory?.(src.story)}
                      >
                        {src.label}
                      </button>
                    ) : src.href ? (
                      <a
                        className={styles.sourceLink}
                        href={src.href}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {src.label}
                      </a>
                    ) : (
                      src.label
                    )}
                  </span>
                ))}
              </p>
            )}

            {/* Tags */}
            {location.tags && location.tags.length > 0 && (
              <div className={styles.tags}>
                {location.tags.map((tag) => (
                  <span key={tag} className={styles.tag}>
                    {tag.replace("-", " ")}
                  </span>
                ))}
              </div>
            )}

            {stories.length > 0 && (
              <section className={styles.stories} aria-labelledby="placard-stories">
                <h3 id="placard-stories" className={styles.storiesTitle}>
                  From the Transcript
                </h3>
                <ul className={styles.storyList}>
                  {stories.map((story) => (
                    <li key={story.articleId}>
                      <button
                        type="button"
                        className={styles.story}
                        onClick={() => onOpenStory?.(story)}
                      >
                        <span className={styles.storyHeadline}>{story.headline}</span>
                        <span className={styles.storyDate}>
                          {formatStoryDate(story.editionDate)}
                        </span>
                        <span className={styles.storyReason}>{story.reason}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {strip.length > 0 && (
              <section className={styles.strip} aria-labelledby="placard-photos">
                <h3 id="placard-photos" className={styles.storiesTitle}>
                  In the paper&rsquo;s photos{" "}
                  <span className={styles.stripCount}>{strip.length}</span>
                </h3>
                <ul className={styles.stripList}>
                  {strip.map((p) => (
                    <li key={p.src}>
                      <button
                        type="button"
                        className={styles.stripItem}
                        onClick={() => onOpenStory?.(p)}
                        title={p.caption}
                      >
                        <span className={styles.stripFrame}>
                          <Image
                            src={p.src}
                            alt={p.caption}
                            fill
                            sizes="9rem"
                            className={styles.stripImage}
                          />
                        </span>
                        <span className={styles.stripYear}>{p.editionDate.slice(0, 4)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div className={styles.ask}>
              <a
                className={styles.askLink}
                href={`/ask?q=${encodeURIComponent(askQuestion(location.name))}`}
                onClick={() => onAsk?.(location.id)}
              >
                Ask the archive about {location.shortName ?? location.name}
              </a>
              <p className={styles.askNote}>
                Opens Ask, where AI answers from the paper&rsquo;s stories and cites them.
              </p>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

export default DetailPlacard;
