"use client";

/**
 * TourContext
 *
 * A guided tour, taken at the reader's own pace: which tour, which stop, how
 * each stop's game went, and the passport of finished tours. Moving to a stop
 * flies the map there; nothing advances on a timer.
 */

import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from "react";
import type OpenSeadragon from "openseadragon";
import { BUILDING_BY_ID, IMAGE } from "@/features/campus-map/lib/buildings";
import { cancelFlight, flyToBox, pixelBox, type Insets } from "@/features/campus-map/lib/focus";
import { track } from "@/features/campus-map/lib/track";
import {
  TOURS,
  SPOT_TRIES,
  isRight,
  readPassport,
  scoreOf,
  spotHit,
  stampPassport,
  type GameResult,
  type Passport,
  type Tour,
} from "@/features/campus-map/lib/tours";

export type { Tour, TourStop } from "@/features/campus-map/lib/tours";

interface TourContextType {
  tours: Tour[];
  activeTour: Tour | null;
  currentStopIndex: number;
  /** stop index -> how its game went */
  results: Record<number, GameResult>;
  score: number;
  /** the last stop is done and the stamp is shown */
  finished: boolean;
  passport: Passport;
  /** the list of tours is open */
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;

  startTour: (tourId: string) => void;
  goToStop: (index: number) => void;
  nextStop: () => void;
  prevStop: () => void;
  /** answer the current stop's choice game */
  answer: (picked: number | boolean) => void;
  /** a tap on the map for the current stop's spot-it game, in image pixels */
  tap: (x: number, y: number) => void;
  exitTour: () => void;
  setViewer: (viewer: OpenSeadragon.Viewer | null) => void;
}

const TourContext = createContext<TourContextType | null>(null);

/** The part of the screen the tour panel covers, so stops are framed beside it */
function tourInsets(): Insets {
  const panel = document.querySelector("[data-tour-panel]")?.getBoundingClientRect();
  if (window.innerWidth <= 720) {
    return { top: 120, bottom: panel ? window.innerHeight - panel.top + 16 : window.innerHeight * 0.55 };
  }
  return { top: 72, bottom: 48, right: panel ? window.innerWidth - panel.left + 24 : 460 };
}

/** A box around image-pixel boxes, for framing a stop together with what its game asks for */
function around(...boxes: { x: number; y: number; w: number; h: number }[]) {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const r = Math.max(...boxes.map((b) => b.x + b.w));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return pixelBox(x, y, r - x, bottom - y);
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function TourProvider({ children }: { children: ReactNode }) {
  const [activeTour, setActiveTour] = useState<Tour | null>(null);
  const [currentStopIndex, setCurrentStopIndex] = useState(0);
  const [results, setResults] = useState<Record<number, GameResult>>({});
  const [finished, setFinished] = useState(false);
  // the menu that shows it opens only after a click, so the server's empty one never shows
  const [passport, setPassport] = useState<Passport>(() =>
    typeof window === "undefined" ? {} : readPassport()
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const viewerRef = useRef<OpenSeadragon.Viewer | null>(null);

  const fly = useCallback((box: { cx: number; cy: number; w: number; h: number }) => {
    const viewer = viewerRef.current;
    if (!viewer?.viewport) return;
    // after the panel has laid out, so its size is known
    requestAnimationFrame(() => flyToBox(viewer, box, tourInsets()));
  }, []);

  // fly to each stop as it comes up; a spot-it game frames its target too
  useEffect(() => {
    if (!activeTour || finished) return;
    const stop = activeTour.stops[currentStopIndex];
    const b = stop && BUILDING_BY_ID.get(stop.placeId);
    if (!b) return;
    const g = stop.game;
    if (g.type === "spot") {
      const t = { x: g.target.x - g.target.r, y: g.target.y - g.target.r, w: g.target.r * 2, h: g.target.r * 2 };
      fly(around(b.box, t));
    } else {
      fly(pixelBox(b.box.x, b.box.y, b.box.w, b.box.h));
    }
  }, [activeTour, currentStopIndex, finished, fly]);

  const startTour = useCallback((tourId: string) => {
    const tour = TOURS.find((t) => t.id === tourId);
    if (!tour) return;
    setActiveTour(tour);
    setCurrentStopIndex(0);
    setResults({});
    setFinished(false);
    setMenuOpen(false);
    track("map_tour_start", { tour: tour.id });
  }, []);

  const goToStop = useCallback(
    (index: number) => {
      if (!activeTour) return;
      setFinished(false);
      setCurrentStopIndex(Math.max(0, Math.min(activeTour.stops.length - 1, index)));
    },
    [activeTour]
  );

  const nextStop = useCallback(() => {
    if (!activeTour || finished) return;
    if (currentStopIndex < activeTour.stops.length - 1) {
      setCurrentStopIndex((i) => i + 1);
      return;
    }
    const score = scoreOf(results);
    setPassport(stampPassport(activeTour.id, score, activeTour.stops.length, today()));
    setFinished(true);
    track("map_tour_finish", { tour: activeTour.id, score });
    // the whole sheet, beside the stamp
    fly(pixelBox(0, 0, IMAGE.width, IMAGE.height, 0));
  }, [activeTour, currentStopIndex, finished, results, fly]);

  const prevStop = useCallback(() => {
    if (!activeTour) return;
    if (finished) {
      setFinished(false);
      return;
    }
    setCurrentStopIndex((i) => Math.max(0, i - 1));
  }, [activeTour, finished]);

  const answer = useCallback(
    (picked: number | boolean) => {
      const game = activeTour?.stops[currentStopIndex]?.game;
      if (!game || game.type === "spot" || results[currentStopIndex]) return;
      setResults((r) => ({ ...r, [currentStopIndex]: { correct: isRight(game, picked), picked } }));
    },
    [activeTour, currentStopIndex, results]
  );

  const tap = useCallback(
    (x: number, y: number) => {
      const game = activeTour?.stops[currentStopIndex]?.game;
      if (!game || game.type !== "spot") return;
      const was = results[currentStopIndex];
      const taps = was?.taps ?? [];
      if (was?.correct || taps.length >= SPOT_TRIES) return;
      const now: GameResult = { correct: spotHit(game, x, y), taps: [...taps, [x, y]] };
      setResults((r) => ({ ...r, [currentStopIndex]: now }));
      // out of tries: show where it was
      if (!now.correct && now.taps!.length >= SPOT_TRIES) {
        const t = game.target;
        fly(pixelBox(t.x - t.r, t.y - t.r, t.r * 2, t.r * 2));
      }
    },
    [activeTour, currentStopIndex, results, fly]
  );

  const exitTour = useCallback(() => {
    cancelFlight();
    setActiveTour(null);
    setCurrentStopIndex(0);
    setResults({});
    setFinished(false);
    viewerRef.current?.viewport?.goHome();
  }, []);

  const setViewer = useCallback((viewer: OpenSeadragon.Viewer | null) => {
    viewerRef.current = viewer;
  }, []);

  // ← → between stops, Esc to leave; not while typing, sliding or moving the map
  useEffect(() => {
    if (!activeTour) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest("input, textarea, select, [role='slider'], [role='application']")) return;
      if (document.querySelector("[aria-modal='true']")) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        nextStop();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        prevStop();
      } else if (e.key === "Escape") {
        e.preventDefault();
        exitTour();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTour, nextStop, prevStop, exitTour]);

  return (
    <TourContext.Provider
      value={{
        tours: TOURS,
        activeTour,
        currentStopIndex,
        results,
        score: scoreOf(results),
        finished,
        passport,
        menuOpen,
        setMenuOpen,
        startTour,
        goToStop,
        nextStop,
        prevStop,
        answer,
        tap,
        exitTour,
        setViewer,
      }}
    >
      {children}
    </TourContext.Provider>
  );
}

export function useTour() {
  const context = useContext(TourContext);
  if (!context) {
    throw new Error("useTour must be used within a TourProvider");
  }
  return context;
}

export default TourProvider;
