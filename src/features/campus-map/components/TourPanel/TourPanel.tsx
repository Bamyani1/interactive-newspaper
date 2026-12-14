"use client";

/**
 * Tours: the "Tours" sign in the header, and the docked panel it opens. The
 * panel lists the tours, then walks a tour one stop at a time: the place and
 * what the paper said about it. The reader sets the pace.
 */

import { useEffect, useRef } from "react";
import { useTour } from "@/features/campus-map/context/TourContext";
import { BUILDING_BY_ID } from "@/features/campus-map/lib/buildings";
import { formatStoryDate, type StoryRef } from "@/features/campus-map/lib/stories";
import styles from "./TourPanel.module.css";

function CloseGlyph() {
  return (
    <svg viewBox="0 0 20 20" className={styles.glyph} aria-hidden="true">
      <path d="M5 5l10 10M15 5 5 15" />
    </svg>
  );
}

/** The sign in the header that opens the tours */
export function TourButton() {
  const { activeTour, menuOpen, setMenuOpen } = useTour();
  if (activeTour) return null;
  return (
    <button
      className={styles.tourButton}
      onClick={() => setMenuOpen(!menuOpen)}
      aria-expanded={menuOpen}
      aria-label="Take a guided tour"
    >
      <span className={styles.signFace}>
        <span className={styles.tourText}>Tours</span>
      </span>
    </button>
  );
}

function TourMenu() {
  const { tours, startTour, setMenuOpen } = useTour();
  return (
    <div className={styles.menu}>
      <div className={styles.dockHead}>
        <h2 className={styles.dockTitle}>Guided tours</h2>
        <button className={styles.closeButton} onClick={() => setMenuOpen(false)} aria-label="Close the tours">
          <CloseGlyph />
        </button>
      </div>
      <p className={styles.menuIntro}>
        Walk the 1936 map with stories from The Transcript, one stop at a time.
      </p>
      <ul className={styles.tourList}>
        {tours.map((t) => (
          <li key={t.id}>
            <button className={styles.tourCard} onClick={() => startTour(t.id)}>
              <span className={styles.tourCardText}>
                <span className={styles.tourName}>{t.title}</span>
                <span className={styles.tourBlurb}>{t.blurb}</span>
                <span className={styles.tourMeta}>{t.stops.length} stops</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Stop({ onOpenStory }: { onOpenStory: (story: StoryRef) => void }) {
  const { activeTour, currentStopIndex, goToStop, nextStop, prevStop, exitTour } = useTour();
  const body = useRef<HTMLDivElement>(null);

  // each stop starts at its top
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [currentStopIndex]);

  if (!activeTour) return null;
  const stop = activeTour.stops[currentStopIndex];
  const place = BUILDING_BY_ID.get(stop.placeId);
  const last = currentStopIndex === activeTour.stops.length - 1;

  return (
    <>
      <div className={styles.dockHead}>
        <p className={styles.tourTitle}>{activeTour.title}</p>
        <button className={styles.closeButton} onClick={exitTour} aria-label="Leave the tour">
          <CloseGlyph />
        </button>
      </div>
      <nav className={styles.progress} aria-label="Stops">
        <ol>
          {activeTour.stops.map((s, i) => {
            return (
              <li key={i}>
                <button
                  className={`${styles.dot} ${i === currentStopIndex ? styles.dotNow : ""} ${
                    i < currentStopIndex ? styles.dotPlayed : ""
                  }`}
                  onClick={() => goToStop(i)}
                  aria-current={i === currentStopIndex ? "step" : undefined}
                  aria-label={`Stop ${i + 1}: ${BUILDING_BY_ID.get(s.placeId)?.name ?? s.title}`}
                >
                  {i + 1}
                </button>
              </li>
            );
          })}
        </ol>
        <span className={styles.progressText}>
          Stop {currentStopIndex + 1} of {activeTour.stops.length}
        </span>
      </nav>

      <div className={styles.stopBody} ref={body}>
        {place && (
          <div className={styles.placeRibbon}>
            <span>{place.name}</span>
          </div>
        )}
        <h2 className={styles.stopTitle} aria-live="polite">
          {stop.title}
        </h2>
        <p className={styles.stopText}>{stop.text}</p>

        {stop.clip && (
          <figure className={styles.clip}>
            <blockquote className={styles.quote}>{stop.clip.quote}</blockquote>
            <figcaption className={styles.clipCite}>
              <span className={styles.clipPaper}>
                The Transcript, {formatStoryDate(stop.clip.editionDate)}
              </span>
              <span className={styles.clipHeadline}>{stop.clip.title ?? stop.clip.headline}</span>
              <button
                className={styles.textButton}
                onClick={() => onOpenStory(stop.clip as StoryRef)}
              >
                Read the whole story
              </button>
            </figcaption>
          </figure>
        )}
      </div>

      <div className={styles.footer}>
        <button className={styles.secondary} onClick={prevStop} disabled={currentStopIndex === 0}>
          Back
        </button>
        <button className={styles.primary} onClick={nextStop}>
          {last ? "Finish the tour" : "Next stop"}
        </button>
      </div>
    </>
  );
}

/** The docked panel: the tour list, or a stop */
export function TourDock({
  onOpenStory,
  hidden = false,
}: {
  onOpenStory: (story: StoryRef) => void;
  /** kept, but out of sight, while a story from a stop is open */
  hidden?: boolean;
}) {
  const { activeTour, menuOpen } = useTour();
  if (!activeTour && !menuOpen) return null;
  return (
    <section
      className={styles.dock}
      hidden={hidden}
      aria-label={activeTour ? `Tour: ${activeTour.title}` : "Guided tours"}
      data-tour-panel
    >
      {activeTour ? <Stop onOpenStory={onOpenStory} /> : <TourMenu />}
    </section>
  );
}

export default TourDock;
