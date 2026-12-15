"use client";

/**
 * The 1936 map of Ohio Wesleyan, restored, with its buildings marked by their
 * own drawn outlines and linked to the Transcript stories about them.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type OpenSeadragon from "openseadragon";
import styles from "./CampusMap.module.css";
import { TourProvider, useTour } from "@/features/campus-map/context/TourContext";
import { TourButton, TourDock } from "@/features/campus-map/components/TourPanel";
import { DetailPlacard } from "@/features/campus-map/components/DetailPlacard";
import { BuildingSearch } from "@/features/campus-map/components/MapChrome/BuildingSearch";
import { ZoomControls } from "@/features/campus-map/components/MapChrome/MapControls";
import { Title } from "@/features/campus-map/components/MapChrome/Title";
import { StoryReader } from "@/features/campus-map/components/StoryReader";
import { Timeline } from "@/features/campus-map/components/Timeline";
import { SinceList } from "@/features/campus-map/components/SinceList";
import {
  BUILDINGS,
  BUILDING_BY_ID,
  ENTRY_BY_ID,
  SINCE_1936,
} from "@/features/campus-map/lib/buildings";
import { photoFor, storiesFor, type StoryRef } from "@/features/campus-map/lib/stories";
import { glowFor, loadMentions, photosFor, type MentionsFile } from "@/features/campus-map/lib/archive";
import { cancelFlight, flyToBuilding } from "@/features/campus-map/lib/focus";
import { stopPoint } from "@/features/campus-map/lib/tours";
import { track } from "@/features/campus-map/lib/track";
import type { MapTiles } from "@/features/campus-map/lib/tiles";

// OpenSeadragon needs the browser (the cover stands in while it loads)
const MapViewer = dynamic(
  () => import("@/features/campus-map/components/MapViewer").then((m) => m.MapViewer),
  { ssr: false }
);
const BuildingLayer = dynamic(
  () => import("@/features/campus-map/components/BuildingLayer").then((m) => m.BuildingLayer),
  { ssr: false }
);

const MAP_IDS = BUILDINGS.map((b) => b.id);
const FIRST_YEAR = "1950";

/** Space the open placard (and the list beside it) takes, so a selected building is framed beside it. */
function placardInsets(listOpen: boolean) {
  if (window.innerWidth <= 720) return { top: 120, bottom: window.innerHeight * 0.58 + 16 };
  return {
    top: 72,
    right: Math.min(368, window.innerWidth - 36) + 36,
    bottom: 64,
    left: listOpen ? 336 : 0,
  };
}

/** The place a link or the history names, if the map knows it */
function placeInUrl(): string | null {
  const place = new URLSearchParams(window.location.search).get("place");
  return place && ENTRY_BY_ID.has(place) ? place : null;
}

function CampusMapView({ tiles }: { tiles: MapTiles }) {
  const [viewer, setViewerState] = useState<OpenSeadragon.Viewer | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [story, setStoryState] = useState<StoryRef | null>(null);
  /** the year slider or the since-1936 list, when open */
  const [panel, setPanel] = useState<"years" | "since" | null>(null);
  const [mentions, setMentions] = useState<MentionsFile | null>(null);
  const [year, setYear] = useState<string>(FIRST_YEAR);
  const [playing, setPlaying] = useState(false);
  const tour = useTour();
  const { setViewer, activeTour, currentStopIndex, menuOpen, setMenuOpen, exitTour } = tour;

  // the map comes up whole: the cover lifts once the first view is sharp (or
  // on its own after two seconds, see .coverFace)
  const [loaded, setLoaded] = useState(false);
  const handleLoaded = useCallback(() => setLoaded(true), []);
  // the address is left alone until the map has read the place it names
  const linkReadRef = useRef(false);

  const handleReady = useCallback(
    (v: OpenSeadragon.Viewer) => {
      setViewerState(v);
      setViewer(v);
      v.addHandler("canvas-press", cancelFlight);
      v.addHandler("canvas-scroll", cancelFlight);
      // a link to one place opens its card once the map is up
      linkReadRef.current = true;
      const linked = placeInUrl();
      const b = linked ? BUILDING_BY_ID.get(linked) : undefined;
      if (linked) {
        setSelectedId(linked);
        track("map_place_open", { place: linked });
        if (b) flyToBuilding(v, b, placardInsets(false));
      }
    },
    [setViewer]
  );

  const setStory = useCallback((s: StoryRef | null) => {
    setStoryState(s);
    if (s) track("map_story_open", { article: s.articleId });
  }, []);

  const select = useCallback(
    (id: string) => {
      const entry = ENTRY_BY_ID.get(id);
      if (!entry) return;
      setMenuOpen(false);
      setSelectedId(id);
      setStoryState(null);
      track("map_place_open", { place: id });
      const b = BUILDING_BY_ID.get(id);
      if (viewer && b) flyToBuilding(viewer, b, placardInsets(panel === "since"));
    },
    [viewer, panel, setMenuOpen]
  );

  // The open card is in the address (?place=slocum-hall): it can be sent, a
  // reload keeps it, and Back closes it. The first card adds a step to the
  // history and going card to card replaces it, so Back never walks through
  // every building; closing a card that added a step takes the step back.
  useEffect(() => {
    if (!linkReadRef.current) return;
    const inUrl = placeInUrl();
    if (inUrl === selectedId) return;
    const state = window.history.state as { mapPlace?: boolean } | null;
    if (!selectedId && state?.mapPlace) {
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    if (selectedId) url.searchParams.set("place", selectedId);
    else url.searchParams.delete("place");
    if (selectedId && !inUrl) {
      window.history.pushState({ ...state, mapPlace: true }, "", url);
    } else {
      window.history.replaceState(state, "", url);
    }
  }, [selectedId]);

  // Back and Forward open and close the card to match
  useEffect(() => {
    const onPopState = () => {
      const place = placeInUrl();
      if (place) select(place);
      else setSelectedId(null);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [select]);

  // on a tour, the map belongs to the tour: taps on buildings don't open cards
  const selectOnMap = useCallback(
    (id: string) => {
      if (!activeTour) select(id);
    },
    [activeTour, select]
  );

  // search always works, and leaves a tour that's running
  const selectFromSearch = useCallback(
    (id: string) => {
      if (activeTour) exitTour();
      select(id);
    },
    [activeTour, exitTour, select]
  );

  // a tour takes the screen: close the card and the side panels
  const [tourShown, setTourShown] = useState(activeTour);
  if (tourShown !== activeTour) {
    setTourShown(activeTour);
    if (activeTour) {
      setSelectedId(null);
      setPanel(null);
      setPlaying(false);
    }
  }

  // the tours list takes the right-hand column from a card or a story
  const [menuShown, setMenuShown] = useState(menuOpen);
  if (menuShown !== menuOpen) {
    setMenuShown(menuOpen);
    if (menuOpen) {
      setSelectedId(null);
      setStoryState(null);
    }
  }

  const openPanel = (p: "years" | "since") => {
    const next = panel === p ? null : p;
    setPanel(next);
    setPlaying(false);
    if (next === "years") {
      track("map_years_open", {});
      if (!mentions) loadMentions().then(setMentions, () => setPanel(null));
    }
    if (next === "since") track("map_since_open", {});
  };

  // the year slider
  const years = panel === "years" && mentions ? mentions : null;
  const glow = useMemo(() => (years ? glowFor(years, year, MAP_IDS) : null), [years, year]);
  const counts = useMemo(() => {
    if (!years) return null;
    const c: Record<string, number> = {};
    for (const id of MAP_IDS) {
      const n = years.places[id]?.[year]?.n ?? 0;
      if (n) c[id] = n;
    }
    return c;
  }, [years, year]);
  const leaders = useMemo(
    () =>
      counts
        ? Object.entries(counts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([id, n]) => ({ id, n, name: BUILDING_BY_ID.get(id)?.name ?? id }))
        : [],
    [counts]
  );

  // a tour's route
  const stop = activeTour ? activeTour.stops[currentStopIndex] : null;
  const route = useMemo(() => {
    if (!activeTour) return null;
    const points = activeTour.stops
      .map(stopPoint)
      .filter((p): p is [number, number] => p !== null);
    return { points, current: currentStopIndex };
  }, [activeTour, currentStopIndex]);

  const tourStopId = stop?.placeId ?? null;
  const highlighted = selectedId ?? tourStopId;
  const selected = selectedId ? (ENTRY_BY_ID.get(selectedId) ?? null) : null;
  const yearFocus =
    years && selected
      ? {
          year,
          n: years.places[selected.id]?.[year]?.n ?? 0,
          stories: years.places[selected.id]?.[year]?.stories ?? [],
        }
      : null;

  // what holds the right-hand column (on a phone, the sheet)
  const side = story || activeTour || menuOpen ? "wide" : selected ? "card" : undefined;

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className={styles.main}
      data-side={side}
      data-sheet={side || panel ? "" : undefined}
    >
      {/* a slight hand-drawn wobble for the controls' ink outlines */}
      <svg className={styles.defs} aria-hidden="true">
        <filter id="inked" x="-2%" y="-10%" width="104%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="1" seed="1936" />
          <feDisplacementMap
            in="SourceGraphic"
            scale="1.8"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </svg>
      <div className={styles.viewer}>
        <MapViewer
          tileSources={tiles.restored}
          sheet={tiles.sheet}
          onReady={handleReady}
          onLoaded={handleLoaded}
        />
      </div>

      {viewer && (
        <BuildingLayer
          viewer={viewer}
          buildings={BUILDINGS}
          selectedId={highlighted}
          onSelect={selectOnMap}
          glow={glow}
          counts={counts}
          route={route}
        />
      )}

      <header className={styles.top}>
        <div className={styles.masthead}>
          <Title />
        </div>
        <div className={styles.search}>
          <BuildingSearch buildings={[...BUILDINGS, ...SINCE_1936]} onSelect={selectFromSearch} />
        </div>
        <div className={styles.tours}>
          <TourButton />
        </div>
      </header>

      {!activeTour && panel !== "years" && (
        <div className={styles.bottomLeft}>
          <div className={styles.extras} role="group" aria-label="More to see">
            <button
              type="button"
              className={styles.extra}
              aria-pressed={false}
              onClick={() => openPanel("years")}
            >
              In the news, 1950–2006
            </button>
            <button
              type="button"
              className={styles.extra}
              aria-pressed={panel === "since"}
              onClick={() => openPanel("since")}
            >
              Built since 1936
            </button>
          </div>
        </div>
      )}
      <div className={styles.bottomRight}>
        <ZoomControls viewer={viewer} />
      </div>

      <div className={styles.under}>
        {panel === "years" && !activeTour && (
          <Timeline
            mentions={mentions}
            year={year}
            onYear={setYear}
            playing={playing}
            onPlaying={setPlaying}
            leaders={leaders}
            onPick={select}
            onClose={() => {
              setPanel(null);
              setPlaying(false);
            }}
          />
        )}
        {panel === "since" && !activeTour && (
          <SinceList
            entries={SINCE_1936}
            selectedId={selectedId}
            onPick={select}
            onClose={() => setPanel(null)}
          />
        )}
      </div>

      <TourDock onOpenStory={setStory} hidden={!!story} />

      <DetailPlacard
        location={selected}
        stories={selected ? storiesFor(selected.id) : []}
        photo={selected ? photoFor(selected.id) : null}
        photos={selected ? photosFor(selected.id) : []}
        yearFocus={yearFocus}
        isOpen={!!selected && !story}
        onClose={() => setSelectedId(null)}
        onOpenStory={setStory}
        onAsk={(id) => track("map_ask", { place: id })}
      />
      <StoryReader
        story={story}
        onClose={() => setStory(null)}
        backLabel={activeTour ? "Back to the tour" : undefined}
      />

      <div className={styles.cover} data-done={loaded || undefined} role="status">
        <div className={styles.coverFace}>
          <p className={styles.coverText}>Unfolding the map</p>
          <span className={styles.coverLine} aria-hidden="true" />
        </div>
      </div>
    </main>
  );
}

export function CampusMap({ tiles }: { tiles: MapTiles }) {
  return (
    <TourProvider>
      <CampusMapView tiles={tiles} />
    </TourProvider>
  );
}
