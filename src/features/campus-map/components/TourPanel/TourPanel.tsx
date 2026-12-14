"use client";

/**
 * Tours: the "Tours" sign in the header, and the docked panel it opens. The
 * panel lists the tours with the reader's passport of stamps, then walks a
 * tour one stop at a time: the place, what the paper said, a game, and a
 * stamp at the end. The reader sets the pace.
 */

import { useEffect, useRef } from "react";
import { useTour } from "@/features/campus-map/context/TourContext";
import { BUILDING_BY_ID } from "@/features/campus-map/lib/buildings";
import { formatStoryDate, type StoryRef } from "@/features/campus-map/lib/stories";
import { SPOT_TRIES, type Tour } from "@/features/campus-map/lib/tours";
import { GameCard } from "./GameCard";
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

/** A passport stamp: inked when earned, a dotted ring when not yet */
function Stamp({ tour, earned, big = false }: { tour: Tour; earned?: { score: number; of: number }; big?: boolean }) {
  return (
    <span
      className={`${styles.stamp} ${earned ? styles.stampInked : styles.stampBlank} ${big ? styles.stampBig : ""}`}
      aria-label={earned ? `${tour.stamp} stamp, ${earned.score} of ${earned.of}` : `${tour.stamp} stamp, not yet earned`}
      role="img"
    >
      <span className={styles.stampWord}>{tour.stamp}</span>
      <span className={styles.stampSmall}>{earned ? `${earned.score}/${earned.of}` : "OWU 1936"}</span>
    </span>
  );
}

function TourMenu() {
  const { tours, passport, startTour, setMenuOpen } = useTour();
  const earned = tours.filter((t) => passport[t.id]).length;
  return (
    <div className={styles.menu}>
      <div className={styles.dockHead}>
        <h2 className={styles.dockTitle}>Guided tours</h2>
        <button className={styles.closeButton} onClick={() => setMenuOpen(false)} aria-label="Close the tours">
          <CloseGlyph />
        </button>
      </div>
      <p className={styles.menuIntro}>
        Walk the 1936 map with stories from The Transcript. Every stop has a quick game. Finish a
        tour to stamp your passport.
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
              <Stamp tour={t} earned={passport[t.id]} />
            </button>
          </li>
        ))}
      </ul>
      <p className={styles.passportLine}>
        Your passport: {earned} of {tours.length} stamps.
      </p>
    </div>
  );
}

function Finish({ onAnother }: { onAnother: () => void }) {
  const { activeTour, score, passport, tours, exitTour, prevStop } = useTour();
  if (!activeTour) return null;
  const of = activeTour.stops.length;
  const line =
    score === of
      ? "A perfect score. The Transcript would like a word about joining the staff."
      : score >= of / 2
        ? "Nicely done. You know your way around 1936."
        : "You saw it all, and that's what counts. Try another tour.";
  return (
    <div className={styles.finish}>
      <p className={styles.finishKicker}>{activeTour.title}: done</p>
      <Stamp tour={activeTour} earned={{ score, of }} big />
      <p className={styles.finishScore}>
        You got {score} of {of}.
      </p>
      <p className={styles.finishLine}>{line}</p>
      <h3 className={styles.passportTitle}>Your passport</h3>
      <ul className={styles.passport}>
        {tours.map((t) => (
          <li key={t.id}>
            <Stamp tour={t} earned={passport[t.id]} />
          </li>
        ))}
      </ul>
      <div className={styles.finishActions}>
        <button className={styles.primary} onClick={onAnother}>
          Take another tour
        </button>
        <button className={styles.secondary} onClick={exitTour}>
          Back to the map
        </button>
        <button className={styles.textButton} onClick={prevStop}>
          Back to the last stop
        </button>
      </div>
    </div>
  );
}

function Stop({ onOpenStory }: { onOpenStory: (story: StoryRef) => void }) {
  const {
    activeTour,
    currentStopIndex,
    results,
    score,
    goToStop,
    nextStop,
    prevStop,
    answer,
    exitTour,
  } = useTour();
  const body = useRef<HTMLDivElement>(null);

  const stopGame = activeTour?.stops[currentStopIndex]?.game;
  const stopResult = results[currentStopIndex];

  // each stop starts at its top; a spot-it game on a phone starts at the game,
  // since the sheet shrinks to leave room for tapping the map
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    el.scrollTop = stopGame?.type === "spot" && window.innerWidth <= 720 ? el.scrollHeight : 0;
  }, [currentStopIndex, stopGame]);

  // once a game is played, keep its answer in view
  useEffect(() => {
    if (!stopResult) return;
    const el = body.current;
    if (el) requestAnimationFrame(() => (el.scrollTop = el.scrollHeight));
  }, [stopResult]);

  if (!activeTour) return null;
  const stop = activeTour.stops[currentStopIndex];
  const place = BUILDING_BY_ID.get(stop.placeId);
  const last = currentStopIndex === activeTour.stops.length - 1;
  const result = results[currentStopIndex];
  const played =
    stop.game.type === "spot"
      ? !!result?.correct || (result?.taps?.length ?? 0) >= SPOT_TRIES
      : !!result;

  return (
    <>
      <div className={styles.dockHead}>
        <p className={styles.tourTitle}>{activeTour.title}</p>
        <span className={styles.score} aria-label={`Score: ${score}`}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M10 2l2.4 5.2 5.6.6-4.2 3.8 1.2 5.6L10 14.4 5 17.2l1.2-5.6L2 7.8l5.6-.6z" />
          </svg>
          {score}
        </span>
        <button className={styles.closeButton} onClick={exitTour} aria-label="Leave the tour">
          <CloseGlyph />
        </button>
      </div>
      <nav className={styles.progress} aria-label="Stops">
        <ol>
          {activeTour.stops.map((s, i) => {
            const r = results[i];
            return (
              <li key={i}>
                <button
                  className={`${styles.dot} ${i === currentStopIndex ? styles.dotNow : ""} ${
                    r?.correct ? styles.dotRight : r ? styles.dotPlayed : ""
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

        <GameCard key={currentStopIndex} game={stop.game} result={result} onAnswer={answer} />
      </div>

      <div className={styles.footer}>
        <button className={styles.secondary} onClick={prevStop} disabled={currentStopIndex === 0}>
          Back
        </button>
        <button className={styles.primary} onClick={nextStop}>
          {last ? "Finish the tour" : played ? "Next stop" : "Skip to the next stop"}
        </button>
      </div>
    </>
  );
}

/** The docked panel: the tour list, a stop, or the stamp at the end */
export function TourDock({ onOpenStory }: { onOpenStory: (story: StoryRef) => void }) {
  const { activeTour, finished, menuOpen, setMenuOpen, exitTour, currentStopIndex, results } =
    useTour();
  if (!activeTour && !menuOpen) return null;
  const game = activeTour && !finished ? activeTour.stops[currentStopIndex]?.game : null;
  const taps = results[currentStopIndex]?.taps?.length ?? 0;
  const aiming = game?.type === "spot" && !results[currentStopIndex]?.correct && taps < SPOT_TRIES;
  return (
    <section
      className={`${styles.dock} ${aiming ? styles.dockAiming : ""}`}
      aria-label={activeTour ? `Tour: ${activeTour.title}` : "Guided tours"}
      data-tour-panel
    >
      {!activeTour ? (
        <TourMenu />
      ) : finished ? (
        <Finish
          onAnother={() => {
            exitTour();
            setMenuOpen(true);
          }}
        />
      ) : (
        <Stop onOpenStory={onOpenStory} />
      )}
    </section>
  );
}

export default TourDock;
