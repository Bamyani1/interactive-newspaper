"use client";

/**
 * Timeline
 *
 * The year slider: pick a year from 1950 to 2006 and the map lights up the
 * places the paper named most that year. Play runs through the years.
 */

import { useEffect, useId, useMemo } from "react";
import { archiveYears, type MentionsFile } from "@/features/campus-map/lib/archive";
import styles from "./Timeline.module.css";

const STEP_MS = 1600;

export interface TimelineProps {
  mentions: MentionsFile | null;
  year: string | null;
  onYear: (year: string) => void;
  playing: boolean;
  onPlaying: (playing: boolean) => void;
  /** The places the paper named most that year, busiest first */
  leaders: { id: string; name: string; n: number }[];
  onPick: (id: string) => void;
  onClose: () => void;
}

export function Timeline({
  mentions,
  year,
  onYear,
  playing,
  onPlaying,
  leaders,
  onPick,
  onClose,
}: TimelineProps) {
  const id = useId();
  const years = useMemo(() => (mentions ? archiveYears(mentions) : []), [mentions]);
  const index = year ? years.indexOf(year) : -1;
  const editions = mentions && year ? (mentions.editions[year] ?? 0) : 0;

  // play: one year at a time, stopping at the last
  useEffect(() => {
    if (!playing || index < 0) return undefined;
    if (index >= years.length - 1) {
      onPlaying(false);
      return undefined;
    }
    const t = setTimeout(() => onYear(years[index + 1]), STEP_MS);
    return () => clearTimeout(t);
  }, [playing, index, years, onYear, onPlaying]);

  return (
    <section className={styles.bar} aria-labelledby={`${id}-title`}>
      <div className={styles.head}>
        <h2 id={`${id}-title`} className={styles.title}>
          The campus in the news
        </h2>
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close the year slider">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M5 5l10 10M15 5 5 15" />
          </svg>
        </button>
      </div>

      {!mentions ? (
        <p className={styles.loading}>Counting the stories…</p>
      ) : (
        <>
          <div className={styles.controls}>
            <button
              type="button"
              className={styles.play}
              onClick={() => {
                // from the end, play starts again at the beginning
                if (!playing && index >= years.length - 1) onYear(years[0]);
                onPlaying(!playing);
              }}
              aria-label={playing ? "Pause" : "Play through the years"}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                {playing ? <path d="M6 4h3v12H6zM11 4h3v12h-3z" /> : <path d="M6 4l10 6-10 6z" />}
              </svg>
            </button>
            <output className={styles.year} htmlFor={`${id}-range`} aria-live="polite">
              {year}
            </output>
            <input
              id={`${id}-range`}
              className={styles.range}
              type="range"
              min={0}
              max={Math.max(0, years.length - 1)}
              step={1}
              value={Math.max(0, index)}
              onChange={(e) => {
                onPlaying(false);
                onYear(years[Number(e.target.value)]);
              }}
              aria-label="Year"
              aria-valuetext={year ?? undefined}
            />
            {/* in the same grid as the slider, so its ends sit under the slider's */}
            <div className={styles.scale} aria-hidden="true">
              <span>{years[0]}</span>
              <span>{years[years.length - 1]}</span>
            </div>
          </div>

          <p className={styles.note}>
            {editions} {editions === 1 ? "issue" : "issues"} from {year} in the archive.
            {leaders.length > 0 ? " Most named:" : " None of these places is named."}
          </p>
          {leaders.length > 0 && (
            <ol className={styles.leaders}>
              {leaders.map((l) => (
                <li key={l.id}>
                  <button type="button" className={styles.leader} onClick={() => onPick(l.id)}>
                    <span>{l.name}</span>
                    <span className={styles.leaderCount}>{l.n}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}

export default Timeline;
