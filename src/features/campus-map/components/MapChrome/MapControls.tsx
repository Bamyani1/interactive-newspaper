"use client";

/**
 * Zoom buttons, and the switch between the restored print and the original scan.
 */

import type OpenSeadragon from "openseadragon";
import styles from "./MapChrome.module.css";

export function ZoomControls({ viewer }: { viewer: OpenSeadragon.Viewer | null }) {
  const zoom = (f: number) => viewer?.viewport.zoomBy(f).applyConstraints();
  return (
    <div className={styles.zoom} role="group" aria-label="Zoom">
      <button className={styles.zoomButton} onClick={() => zoom(1.6)} aria-label="Zoom in">
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M10 4v12M4 10h12" />
        </svg>
      </button>
      <button className={styles.zoomButton} onClick={() => zoom(1 / 1.6)} aria-label="Zoom out">
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M4 10h12" />
        </svg>
      </button>
      <button
        className={styles.zoomButton}
        onClick={() => viewer?.viewport.goHome()}
        aria-label="Show the whole map"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />
        </svg>
      </button>
    </div>
  );
}

export interface ViewSwitchesProps {
  showOriginal: boolean;
  onShowOriginal: (v: boolean) => void;
}

export function ViewSwitches({ showOriginal, onShowOriginal }: ViewSwitchesProps) {
  return (
    <div className={styles.switches}>
      <div className={styles.segmented} role="radiogroup" aria-label="Print">
        <button
          role="radio"
          aria-checked={!showOriginal}
          className={styles.segment}
          onClick={() => onShowOriginal(false)}
        >
          Restored print
        </button>
        <button
          role="radio"
          aria-checked={showOriginal}
          className={styles.segment}
          onClick={() => onShowOriginal(true)}
        >
          Original scan
        </button>
      </div>
    </div>
  );
}
