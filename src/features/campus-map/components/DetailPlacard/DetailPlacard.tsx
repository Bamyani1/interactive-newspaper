"use client";

/**
 * DetailPlacard
 *
 * A paper label for the selected building, beside the map. Not modal: the map
 * stays usable while it is open.
 */

import { useEffect, useCallback } from "react";
import {
  formatStoryDate,
  type BuildingPhoto,
  type BuildingStory,
  type StoryRef,
} from "@/features/campus-map/lib/stories";
import styles from "./DetailPlacard.module.css";

export interface LocationDetails {
  id: string;
  name: string;
  shortName?: string;
  yearBuilt?: number;
  yearAcquired?: number;
  shortDescription?: string;
  longDescription?: string;
  tags?: string[];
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
  /** Called when a story, or the photo's story, is chosen */
  onOpenStory?: (story: StoryRef) => void;
}

export function DetailPlacard({
  location,
  isOpen,
  onClose,
  stories = [],
  photo = null,
  onOpenStory,
}: DetailPlacardProps) {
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
        className={`${styles.placard} ${isOpen ? styles.open : ""}`}
        role="dialog"
        aria-modal="false"
        aria-labelledby="placard-title"
      >
        {/* Close button */}
        <button className={styles.closeButton} onClick={onClose} aria-label="Close detail view">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M5 5l10 10M15 5 5 15" />
          </svg>
        </button>

        {/* Content - only render if location exists */}
        {location && (
          <div className={styles.content}>
            <header className={styles.header}>
              <div className={styles.nameRibbon}>
                <h2 id="placard-title" className={styles.title}>
                  {location.name}
                </h2>
              </div>
              {(location.yearBuilt || location.yearAcquired) && (
                <p className={styles.year}>
                  {location.yearBuilt && <span>Built {location.yearBuilt}</span>}
                  {location.yearAcquired && location.yearAcquired !== location.yearBuilt && (
                    <span className={styles.acquired}>Acquired {location.yearAcquired}</span>
                  )}
                </p>
              )}
            </header>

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
          </div>
        )}
      </aside>
    </div>
  );
}

export default DetailPlacard;
