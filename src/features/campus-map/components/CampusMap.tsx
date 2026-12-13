"use client";

/**
 * The 1936 map of Ohio Wesleyan, restored, with its buildings marked by their
 * own drawn outlines and linked to the Transcript stories about them.
 */

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import type OpenSeadragon from "openseadragon";
import styles from "./CampusMap.module.css";
import { TourProvider, useTour } from "@/features/campus-map/context/TourContext";
import { TourPanel } from "@/features/campus-map/components/TourPanel";
import { DetailPlacard } from "@/features/campus-map/components/DetailPlacard";
import { BuildingSearch } from "@/features/campus-map/components/MapChrome/BuildingSearch";
import { ViewSwitches, ZoomControls } from "@/features/campus-map/components/MapChrome/MapControls";
import { Title } from "@/features/campus-map/components/MapChrome/Title";
import { StoryReader } from "@/features/campus-map/components/StoryReader";
import { BUILDINGS, BUILDING_BY_ID } from "@/features/campus-map/lib/buildings";
import { photoFor, storiesFor, type StoryRef } from "@/features/campus-map/lib/stories";
import { cancelFlight, flyToBuilding } from "@/features/campus-map/lib/focus";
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

/** Space the open placard takes, so a selected building is framed beside it. */
function placardInsets() {
  if (window.innerWidth <= 720) return { top: 120, bottom: window.innerHeight * 0.58 + 16 };
  return { top: 72, right: Math.min(368, window.innerWidth - 36) + 36, bottom: 64 };
}

function CampusMapView({ tiles }: { tiles: MapTiles }) {
  const [viewer, setViewerState] = useState<OpenSeadragon.Viewer | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [story, setStory] = useState<StoryRef | null>(null);
  const { setViewer, activeTour, currentStopIndex, isPaused, pauseTour } = useTour();

  const handleReady = useCallback(
    (v: OpenSeadragon.Viewer) => {
      setViewerState(v);
      setViewer(v);
      v.addHandler("canvas-press", cancelFlight);
      v.addHandler("canvas-scroll", cancelFlight);
    },
    [setViewer]
  );

  const select = useCallback(
    (id: string) => {
      const b = BUILDING_BY_ID.get(id);
      if (!b) return;
      if (activeTour && !isPaused) pauseTour();
      setSelectedId(id);
      setStory(null);
      if (viewer) flyToBuilding(viewer, b, placardInsets());
    },
    [viewer, activeTour, isPaused, pauseTour]
  );

  const tourStopId = activeTour?.stops[currentStopIndex]?.locationId ?? null;
  const highlighted = selectedId ?? tourStopId;
  const selected = selectedId ? (BUILDING_BY_ID.get(selectedId) ?? null) : null;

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
          showOriginal={showOriginal}
          onReady={handleReady}
        />
      </div>

      {viewer && (
        <BuildingLayer
          viewer={viewer}
          buildings={BUILDINGS}
          selectedId={highlighted}
          onSelect={select}
        />
      )}

      <header className={styles.top}>
        <div className={styles.masthead}>
          <Title />
        </div>
        <div className={styles.search}>
          <BuildingSearch buildings={BUILDINGS} onSelect={select} />
        </div>
        <div className={styles.tours}>
          <TourPanel />
        </div>
      </header>

      {!activeTour && (
        <div className={styles.bottomLeft}>
          <ViewSwitches showOriginal={showOriginal} onShowOriginal={setShowOriginal} />
        </div>
      )}
      <div className={styles.bottomRight}>
        <ZoomControls viewer={viewer} />
      </div>

      <DetailPlacard
        location={selected}
        stories={selected ? storiesFor(selected.id) : []}
        photo={selected ? photoFor(selected.id) : null}
        isOpen={!!selected && !story}
        onClose={() => setSelectedId(null)}
        onOpenStory={setStory}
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
