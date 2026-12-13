"use client";

/**
 * TourPanel
 *
 * The "Tours" button, the list of guided tours, and while a tour runs, its
 * narration and controls.
 */

import { useState } from "react";
import { useTour } from "@/features/campus-map/context/TourContext";
import { BUILDING_BY_ID } from "@/features/campus-map/lib/buildings";
import styles from "./TourPanel.module.css";

const Icon = {
  prev: <path d="M6 4v12M16 4 8 10l8 6z" />,
  next: <path d="M14 4v12M4 4l8 6-8 6z" />,
  pause: <path d="M6 4h3v12H6zM11 4h3v12h-3z" />,
  play: <path d="M6 4l10 6-10 6z" />,
  close: <path d="M5 5l10 10M15 5 5 15" />,
};

function Glyph({ d }: { d: React.ReactNode }) {
  return (
    <svg viewBox="0 0 20 20" className={styles.glyph} aria-hidden="true">
      {d}
    </svg>
  );
}

export function TourPanel() {
  const {
    tours,
    activeTour,
    currentStopIndex,
    isPlaying,
    isPaused,
    startTour,
    nextStop,
    prevStop,
    pauseTour,
    resumeTour,
    exitTour,
  } = useTour();

  const [isExpanded, setIsExpanded] = useState(false);

  const currentStop = activeTour?.stops[currentStopIndex];
  const totalStops = activeTour?.stops.length || 0;
  const isLastStop = !!(activeTour && currentStopIndex >= activeTour.stops.length - 1);
  const isTourComplete = !!(
    activeTour &&
    !isPlaying &&
    currentStopIndex >= activeTour.stops.length - 1
  );

  const handleSelectTour = (tourId: string) => {
    startTour(tourId);
    setIsExpanded(false);
  };

  const handleExit = () => {
    exitTour();
    setIsExpanded(false);
  };

  if (activeTour) {
    const stopName = currentStop ? BUILDING_BY_ID.get(currentStop.locationId)?.name : undefined;
    return (
      <div className={styles.panel}>
        <section
          className={styles.activePanel}
          aria-label={`Tour: ${activeTour.title}`}
          data-tour-panel
        >
          <div className={styles.header}>
            <span className={styles.tourTitle}>{activeTour.title}</span>
            <button className={styles.exitButton} onClick={handleExit} aria-label="Exit tour">
              <Glyph d={Icon.close} />
            </button>
          </div>

          <ol className={styles.stops} aria-hidden="true">
            {activeTour.stops.map((s, i) => (
              <li
                key={s.locationId + i}
                className={
                  i < currentStopIndex
                    ? styles.stopDone
                    : i === currentStopIndex
                      ? styles.stopNow
                      : ""
                }
              />
            ))}
          </ol>
          <div className={styles.progressText}>
            Stop {currentStopIndex + 1} of {totalStops}
            {stopName && <span className={styles.stopName}>{stopName}</span>}
            {isPaused && <span className={styles.pausedBadge}>Paused</span>}
          </div>

          {currentStop && !isTourComplete && (
            <p className={styles.narration} aria-live="polite">
              {currentStop.narration}
            </p>
          )}

          {isTourComplete && (
            <p className={styles.completeMessage} aria-live="polite">
              That’s the end of the tour. Pick another, or explore on your own.
            </p>
          )}

          <div className={styles.controls}>
            <button
              className={styles.controlButton}
              onClick={prevStop}
              disabled={currentStopIndex === 0}
              aria-label="Previous stop"
            >
              <Glyph d={Icon.prev} />
            </button>
            <button
              className={`${styles.controlButton} ${styles.playPause}`}
              onClick={isPaused ? resumeTour : pauseTour}
              disabled={isTourComplete}
              aria-label={isPaused ? "Resume tour" : "Pause tour"}
            >
              <Glyph d={isPaused ? Icon.play : Icon.pause} />
            </button>
            <button
              className={styles.controlButton}
              onClick={nextStop}
              disabled={isLastStop}
              aria-label="Next stop"
            >
              <Glyph d={Icon.next} />
            </button>
          </div>

          <div className={styles.keyboardHints}>
            <span>Space: Pause</span>
            <span>←→: Navigate</span>
            <span>Esc: Exit</span>
          </div>
        </section>
      </div>
    );
  }

  if (!isExpanded) {
    return (
      <button
        className={styles.tourButton}
        onClick={() => setIsExpanded(true)}
        aria-label="Take a guided tour"
      >
        <span className={styles.signFace}>
          <span className={styles.tourText}>Tours</span>
        </span>
      </button>
    );
  }

  return (
    <div className={styles.panel}>
      <section className={styles.selector} aria-labelledby="tour-heading">
        <div className={styles.selectorHeader}>
          <h3 id="tour-heading">Guided tours</h3>
          <button
            className={styles.closeButton}
            onClick={() => setIsExpanded(false)}
            aria-label="Close tour menu"
          >
            <Glyph d={Icon.close} />
          </button>
        </div>

        <div className={styles.tourList}>
          {tours.map((tour) => (
            <button
              key={tour.id}
              className={styles.tourCard}
              onClick={() => handleSelectTour(tour.id)}
            >
              <h4>{tour.title}</h4>
              <p className={styles.tourDescription}>{tour.description}</p>
              <p className={styles.tourMeta}>
                {tour.stops.length} stops, about {tour.estimatedDuration}
              </p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

export default TourPanel;
