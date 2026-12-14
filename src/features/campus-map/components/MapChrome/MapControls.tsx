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

export type PrintView = "restored" | "original" | "compare";

export interface ViewSwitchesProps {
  view: PrintView;
  onView: (v: PrintView) => void;
}

const VIEWS: { id: PrintView; label: string }[] = [
  { id: "restored", label: "Restored print" },
  { id: "original", label: "Original scan" },
  { id: "compare", label: "Compare" },
];

export function ViewSwitches({ view, onView }: ViewSwitchesProps) {
  return (
    <div className={styles.switches}>
      <div className={styles.segmented} role="radiogroup" aria-label="Print">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            role="radio"
            aria-checked={view === v.id}
            className={styles.segment}
            onClick={() => onView(v.id)}
          >
            {v.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The line between the original scan (left) and the restored print (right), dragged to compare */
export function CompareDivider({ at, onMove }: { at: number; onMove: (at: number) => void }) {
  const move = (clientX: number, el: HTMLElement) => {
    const r = el.parentElement!.getBoundingClientRect();
    onMove(Math.min(0.97, Math.max(0.03, (clientX - r.left) / r.width)));
  };
  return (
    <div className={styles.compare} style={{ left: `${at * 100}%` }}>
      <span className={styles.compareLabel} data-side="left">
        Original scan
      </span>
      <span className={styles.compareLabel} data-side="right">
        Restored print
      </span>
      <div
        className={styles.compareHandle}
        role="slider"
        tabIndex={0}
        aria-label="Compare the original scan with the restored print"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(at * 100)}
        aria-valuetext={`${Math.round(at * 100)}% original`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e.clientX, e.currentTarget.parentElement!);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            move(e.clientX, e.currentTarget.parentElement!);
          }
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.03;
          if (e.key === "ArrowLeft") onMove(Math.max(0.03, at - step));
          else if (e.key === "ArrowRight") onMove(Math.min(0.97, at + step));
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M7 5 2 10l5 5M13 5l5 5-5 5" />
        </svg>
      </div>
    </div>
  );
}
