"use client";

/**
 * The 1936 map of Ohio Wesleyan, restored, with its buildings marked by their
 * own drawn outlines and linked to the Transcript stories about them.
 */

import { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type OpenSeadragon from "openseadragon";
import styles from "./CampusMap.module.css";
import { TourProvider, useTour } from "@/features/campus-map/context/TourContext";
import { TourButton, TourDock } from "@/features/campus-map/components/TourPanel";
import { DetailPlacard } from "@/features/campus-map/components/DetailPlacard";
import { BuildingSearch } from "@/features/campus-map/components/MapChrome/BuildingSearch";
import {
  CompareDivider,
  ViewSwitches,
  ZoomControls,
  type PrintView,
} from "@/features/campus-map/components/MapChrome/MapControls";
import { Title } from "@/features/campus-map/components/MapChrome/Title";
import { StoryReader } from "@/features/campus-map/components/StoryReader";
import { Timeline } from "@/features/campus-map/components/Timeline";
import { SinceList } from "@/features/campus-map/components/SinceList";
import type { MapMark } from "@/features/campus-map/components/BuildingLayer";
import {
  BUILDINGS,
  BUILDING_BY_ID,
  ENTRY_BY_ID,
  SINCE_1936,
} from "@/features/campus-map/lib/buildings";
import { photoFor, storiesFor, type StoryRef } from "@/features/campus-map/lib/stories";
import { glowFor, loadMentions, photosFor, type MentionsFile } from "@/features/campus-map/lib/archive";
import { cancelFlight, flyToBuilding } from "@/features/campus-map/lib/focus";
import { SPOT_TRIES, stopPoint } from "@/features/campus-map/lib/tours";
import { track } from "@/features/campus-map/lib/track";
import type { MapTiles } from "@/features/campus-map/lib/tiles";

// OpenSeadragon needs the browser
const MapViewer = dynamic(
  () => import("@/features/campus-map/components/MapViewer").then((m) => m.MapViewer),
  {
    ssr: false,
    loading: () => <div className={styles.loading}>Unfolding the map…</div>,
  }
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

function CampusMapView({ tiles }: { tiles: MapTiles }) {
  const [viewer, setViewerState] = useState<OpenSeadragon.Viewer | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<PrintView>("restored");
  const [compareAt, setCompareAt] = useState(0.5);
  const [story, setStoryState] = useState<StoryRef | null>(null);
  /** the year slider or the since-1936 list, when open */
  const [panel, setPanel] = useState<"years" | "since" | null>(null);
  const [mentions, setMentions] = useState<MentionsFile | null>(null);
  const [year, setYear] = useState<string>(FIRST_YEAR);
  const [playing, setPlaying] = useState(false);
  const tour = useTour();
  const { setViewer, activeTour, currentStopIndex, finished, results, setMenuOpen, exitTour } = tour;

  const handleReady = useCallback(
    (v: OpenSeadragon.Viewer) => {
      setViewerState(v);
      setViewer(v);
      v.addHandler("canvas-press", cancelFlight);
      v.addHandler("canvas-scroll", cancelFlight);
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

  const changeView = (v: PrintView) => {
    setView(v);
    if (v === "compare") track("map_compare_open", {});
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

  // a tour's route, and its spot-it game
  const stop = activeTour && !finished ? activeTour.stops[currentStopIndex] : null;
  const route = useMemo(() => {
    if (!activeTour) return null;
    const points = activeTour.stops
      .map(stopPoint)
      .filter((p): p is [number, number] => p !== null);
    return { points, current: finished ? points.length : currentStopIndex };
  }, [activeTour, currentStopIndex, finished]);
  const spot = stop?.game.type === "spot" ? stop.game : null;
  const spotResult = results[currentStopIndex];
  const spotOpen = !!spot && !spotResult?.correct && (spotResult?.taps?.length ?? 0) < SPOT_TRIES;
  const marks = useMemo<MapMark[]>(() => {
    if (!spot) return [];
    const spotTaps = spotResult?.taps ?? [];
    const m: MapMark[] = spotTaps
      .filter((_, i) => !(spotResult?.correct && i === spotTaps.length - 1))
      .map(([x, y], i) => ({ key: `tap-${i}`, x, y, kind: "miss" }));
    if (spotResult?.correct) m.push({ key: "hit", x: spot.target.x, y: spot.target.y, kind: "hit" });
    else if (spotTaps.length >= SPOT_TRIES)
      m.push({ key: "answer", x: spot.target.x, y: spot.target.y, kind: "answer" });
    return m;
  }, [spot, spotResult]);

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

  return (
    <main id="main-content" tabIndex={-1} className={styles.main}>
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
          originalSource={tiles.original}
          showOriginal={view === "original"}
          compareAt={view === "compare" && !activeTour ? compareAt : null}
          onReady={handleReady}
        />
        {view === "compare" && !activeTour && viewer && (
          <CompareDivider at={compareAt} onMove={setCompareAt} />
        )}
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
          marks={marks}
          onAim={spotOpen ? tour.tap : null}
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
          <ViewSwitches view={view} onView={changeView} />
        </div>
      )}
      <div className={styles.bottomRight}>
        <ZoomControls viewer={viewer} />
      </div>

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

      <TourDock onOpenStory={setStory} />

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
      <StoryReader story={story} onClose={() => setStory(null)} />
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
