"use client";

/**
 * TourContext
 *
 * Manages guided tour state and navigation.
 */

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  ReactNode,
} from "react";
import type OpenSeadragon from "openseadragon";
import { BUILDING_BY_ID } from "@/features/campus-map/lib/buildings";
import { flyToBuilding, cancelFlight } from "@/features/campus-map/lib/focus";
import toursData from "@/features/campus-map/data/tours.json";

// Types
export interface TourStop {
  locationId: string;
  narration: string;
  pauseDuration?: number;
}

export interface Tour {
  id: string;
  title: string;
  subtitle: string;
  color: string;
  description: string;
  estimatedDuration: string;
  stops: TourStop[];
}

interface TourContextType {
  // State
  tours: Tour[];
  activeTour: Tour | null;
  currentStopIndex: number;
  isPlaying: boolean;
  isPaused: boolean;
  currentTourColor: string | null;

  // Actions
  startTour: (tourId: string) => void;
  nextStop: () => void;
  prevStop: () => void;
  pauseTour: () => void;
  resumeTour: () => void;
  exitTour: () => void;
  setViewer: (viewer: OpenSeadragon.Viewer | null) => void;
}

const TourContext = createContext<TourContextType | null>(null);

// Default pause duration in ms
const DEFAULT_PAUSE_DURATION = 5000;
const FLIGHT_DURATION = 2.5; // seconds

interface TourProviderProps {
  children: ReactNode;
}

export function TourProvider({ children }: TourProviderProps) {
  const [activeTour, setActiveTour] = useState<Tour | null>(null);
  const [currentStopIndex, setCurrentStopIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);

  const viewerRef = useRef<OpenSeadragon.Viewer | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  const tours = toursData.tours as Tour[];

  // Clear timer
  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // Fly to a stop, framing the building above the tour's caption bar
  const navigateToLocation = useCallback((locationId: string) => {
    const viewer = viewerRef.current;
    if (!viewer || !viewer.viewport) return;

    const building = BUILDING_BY_ID.get(locationId);
    if (!building) return;

    const panel = document.querySelector("[data-tour-panel]")?.getBoundingClientRect();
    flyToBuilding(viewer, building, { top: 72, bottom: panel ? panel.height + 32 : 240 });
  }, []);

  // Start auto-advance timer
  const startTimer = useCallback(
    (duration: number) => {
      clearTimer();
      timerRef.current = setTimeout(() => {
        // Auto-advance to next stop
        setCurrentStopIndex((prev) => {
          const nextIndex = prev + 1;
          if (activeTour && nextIndex >= activeTour.stops.length) {
            // Tour complete
            setIsPlaying(false);
            return prev;
          }
          return nextIndex;
        });
      }, duration);
    },
    [clearTimer, activeTour]
  );

  // Effect: Navigate when stop changes
  useEffect(() => {
    if (!activeTour || !isPlaying || isPaused) return;

    const stop = activeTour.stops[currentStopIndex];
    if (!stop) return;

    // Navigate to the stop location
    navigateToLocation(stop.locationId);

    // Start timer for auto-advance (after flight completes)
    const flightTime = FLIGHT_DURATION * 1000;
    const pauseTime = stop.pauseDuration || DEFAULT_PAUSE_DURATION;

    setTimeout(() => {
      if (!isPaused) {
        startTimer(pauseTime);
      }
    }, flightTime);

    return () => clearTimer();
  }, [
    activeTour,
    currentStopIndex,
    isPlaying,
    isPaused,
    navigateToLocation,
    startTimer,
    clearTimer,
  ]);

  // Actions
  const startTour = useCallback(
    (tourId: string) => {
      const tour = tours.find((t) => t.id === tourId);
      if (!tour) return;

      setActiveTour(tour);
      setCurrentStopIndex(0);
      setIsPlaying(true);
      setIsPaused(false);
    },
    [tours]
  );

  const nextStop = useCallback(() => {
    if (!activeTour) return;

    clearTimer();
    if (currentStopIndex < activeTour.stops.length - 1) {
      setCurrentStopIndex((prev) => prev + 1);
    } else {
      // Tour complete
      setIsPlaying(false);
    }
  }, [activeTour, currentStopIndex, clearTimer]);

  const prevStop = useCallback(() => {
    if (!activeTour) return;

    clearTimer();
    if (currentStopIndex > 0) {
      setCurrentStopIndex((prev) => prev - 1);
    }
  }, [activeTour, currentStopIndex, clearTimer]);

  const pauseTour = useCallback(() => {
    setIsPaused(true);
    clearTimer();
  }, [clearTimer]);

  const resumeTour = useCallback(() => {
    setIsPaused(false);
  }, []);

  const exitTour = useCallback(() => {
    clearTimer();
    cancelFlight();
    setActiveTour(null);
    setCurrentStopIndex(0);
    setIsPlaying(false);
    setIsPaused(false);

    // Return to home view
    if (viewerRef.current?.viewport) {
      viewerRef.current.viewport.goHome();
    }
  }, [clearTimer]);

  const setViewer = useCallback((viewer: OpenSeadragon.Viewer | null) => {
    viewerRef.current = viewer;
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!activeTour) return;

      switch (e.key) {
        case "Escape":
          e.preventDefault();
          exitTour();
          break;
        case " ":
          e.preventDefault();
          if (isPaused) {
            resumeTour();
          } else {
            pauseTour();
          }
          break;
        case "ArrowRight":
          if (isPlaying) {
            e.preventDefault();
            nextStop();
          }
          break;
        case "ArrowLeft":
          if (isPlaying) {
            e.preventDefault();
            prevStop();
          }
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeTour, isPlaying, isPaused, exitTour, pauseTour, resumeTour, nextStop, prevStop]);

  // Compute current tour color
  const currentTourColor = activeTour?.color || null;

  return (
    <TourContext.Provider
      value={{
        tours,
        activeTour,
        currentStopIndex,
        isPlaying,
        isPaused,
        currentTourColor,
        startTour,
        nextStop,
        prevStop,
        pauseTour,
        resumeTour,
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
