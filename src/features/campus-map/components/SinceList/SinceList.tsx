"use client";

/**
 * SinceList
 *
 * Buildings put up after the map was drawn. The 1936 sheet isn't drawn to
 * scale, so they get a list beside it rather than pins on it.
 */

import { useId } from "react";
import type { Entry } from "@/features/campus-map/lib/buildings";
import styles from "./SinceList.module.css";

export interface SinceListProps {
  entries: Entry[];
  selectedId: string | null;
  onPick: (id: string) => void;
  onClose: () => void;
}

export function SinceList({ entries, selectedId, onPick, onClose }: SinceListProps) {
  const id = useId();
  return (
    <section className={styles.panel} aria-labelledby={`${id}-title`}>
      <div className={styles.head}>
        <h2 id={`${id}-title`} className={styles.title}>
          Built since 1936
        </h2>
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close the list">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M5 5l10 10M15 5 5 15" />
          </svg>
        </button>
      </div>
      <p className={styles.intro}>
        Not on the map: these went up after it was drawn. The drawing isn&rsquo;t to scale, so
        they&rsquo;re listed here instead.
      </p>
      <ol className={styles.list}>
        {entries.map((e) => (
          <li key={e.id}>
            <button
              type="button"
              className={styles.item}
              aria-current={e.id === selectedId ? "true" : undefined}
              onClick={() => onPick(e.id)}
            >
              <span className={styles.year}>{e.yearBuilt}</span>
              <span className={styles.name}>{e.name}</span>
              {e.yearGone && <span className={styles.gone}>gone {e.yearGone}</span>}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default SinceList;
