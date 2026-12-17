"use client";

/**
 * TourContext
 *
 * A guided tour, taken at the reader's own pace: which tour and which stop.
 * Moving to a stop flies the map there; nothing advances on a timer.
 */

import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from "react";
import type OpenSeadragon from "openseadragon";
import { BUILDING_BY_ID } from "@/features/campus-map/lib/buildings";
import { cancelFlight, flyToBox, pixelBox, type Insets } from "@/features/campus-map/lib/focus";
import { track } from "@/features/campus-map/lib/track";
import { TOURS, type Tour } from "@/features/campus-map/lib/tours";

export type { Tour, TourStop } from "@/features/campus-map/lib/tours";

interface TourContextType {
  tours: Tour[];
  activeTour: Tour | null;
  currentStopIndex: number;
  /** the list of tours is open */
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;

  startTour: (tourId: string) => void;
  goToStop: (index: number) => void;
  /** the next stop; past the last one, the tour ends and the list of tours opens */
  nextStop: () => void;
  prevStop: () => void;
  exitTour: () => void;
  setViewer: (viewer: OpenSeadragon.Viewer | null) => void;
}

const TourContext = createContext<TourContextType | null>(null);

/** The part of the screen the tour panel covers, so stops are framed beside it */
function tourInsets(): Insets {
  // offsetTop/Left: where the panel settles, not where its slide-in has it now
  const panel = document.querySelector<HTMLElement>("[data-tour-panel]");
  if (window.innerWidth <= 720) {
    return { top: 120, bottom: panel ? window.innerHeight - panel.offsetTop + 16 : window.innerHeight * 0.55 };
  }
  return { top: 72, bottom: 48, right: panel ? window.innerWidth - panel.offsetLeft + 24 : 460 };
}

export function TourProvider({ children }: { children: ReactNode }) {
  const [activeTour, setActiveTour] = useState<Tour | null>(null);
  const [currentStopIndex, setCurrentStopIndex] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const viewerRef = useRef<OpenSeadragon.Viewer | null>(null);
  const tourFinishedRef = useRef(false);
  const stopReachedRef = useRef(0);

  useEffect(() => {
    stopReachedRef.current = Math.max(stopReachedRef.current, currentStopIndex);
  }, [currentStopIndex]);

  // A tour that ends any way but its last stop (Exit, Escape, a search, or
  // leaving the page) is logged with how far the reader got.
  useEffect(() => {
    if (!activeTour) return undefined;
    tourFinishedRef.current = false;
    stopReachedRef.current = 0;
    return () => {
      if (tourFinishedRef.current) return;
      track("map_tour_exit", {
        tour: activeTour.id,
        stop: stopReachedRef.current + 1,
        stops: activeTour.stops.length,
      });
    };
  }, [activeTour]);

  const fly = useCallback((box: { cx: number; cy: number; w: number; h: number }) => {
    const viewer = viewerRef.current;
    if (!viewer?.viewport) return;
    // after the panel has laid out, so its size is known
    requestAnimationFrame(() => flyToBox(viewer, box, tourInsets()));
  }, []);

  // fly to each stop as it comes up
  useEffect(() => {
    if (!activeTour) return;
    const b = BUILDING_BY_ID.get(activeTour.stops[currentStopIndex]?.placeId ?? "");
    if (b) fly(pixelBox(b.box.x, b.box.y, b.box.w, b.box.h));
  }, [activeTour, currentStopIndex, fly]);

  const startTour = useCallback((tourId: string) => {
    const tour = TOURS.find((t) => t.id === tourId);
    if (!tour) return;
    setActiveTour(tour);
    setCurrentStopIndex(0);
    setMenuOpen(false);
    track("map_tour_start", { tour: tour.id });
  }, []);

  const goToStop = useCallback(
    (index: number) => {
      if (!activeTour) return;
      setCurrentStopIndex(Math.max(0, Math.min(activeTour.stops.length - 1, index)));
    },
    [activeTour]
  );

  const exitTour = useCallback(() => {
    cancelFlight();
    setActiveTour(null);
    setCurrentStopIndex(0);
    viewerRef.current?.viewport?.goHome();
  }, []);

  const nextStop = useCallback(() => {
    if (!activeTour) return;
    if (currentStopIndex < activeTour.stops.length - 1) {
      setCurrentStopIndex((i) => i + 1);
      return;
    }
    track("map_tour_finish", { tour: activeTour.id });
    tourFinishedRef.current = true;
    exitTour();
    setMenuOpen(true);
  }, [activeTour, currentStopIndex, exitTour]);

  const prevStop = useCallback(() => {
    if (!activeTour) return;
    setCurrentStopIndex((i) => Math.max(0, i - 1));
  }, [activeTour]);

  const setViewer = useCallback((viewer: OpenSeadragon.Viewer | null) => {
    viewerRef.current = viewer;
  }, []);

  // ← → between stops, Esc to leave; not while typing, sliding or moving the map
  useEffect(() => {
    if (!activeTour) return undefined;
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
        menuOpen,
        setMenuOpen,
        startTour,
        goToStop,
        nextStop,
        prevStop,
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
