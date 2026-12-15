"use client";

/**
 * MapViewer
 *
 * Deep-zoom viewer for the 1936 map's restored print, lying on a walnut desk
 * in a dark room.
 * The desk is kept in the map's own coordinates, so zooming in leans over all
 * of it: the desk goes out of focus, and the view heads for the print.
 */

import { useEffect, useRef, useCallback, useState, forwardRef, useImperativeHandle } from "react";
import OpenSeadragon from "openseadragon";
import styles from "./MapViewer.module.css";
import { MAP } from "@/features/campus-map/lib/constants";
import type { DeepZoomSource, PlacedSource, Sheet } from "@/features/campus-map/lib/tiles";
import { zoomInView } from "@/features/campus-map/lib/zoom";

// zoom in by `factor` at `at` (map coordinates), heading for the print
function placed({ source, x, y, width }: PlacedSource) {
  return { tileSource: source, x, y, width };
}

function zoomTowardMap(viewer: OpenSeadragon.Viewer, factor: number, at: OpenSeadragon.Point) {
  const { viewport } = viewer;
  const step = Math.min(factor, viewport.getMaxZoom() / viewport.getZoom());
  if (step <= 1 || !viewer.world.getItemCount()) return;
  const sheet = viewer.world.getHomeBounds();
  const next = zoomInView(viewport.getBounds(), sheet, step, at);
  viewport.fitBounds(new OpenSeadragon.Rect(next.x, next.y, next.width, next.height));
}

/** OpenSeadragon's record of which tiles hide the blurrier ones under them
    (private, so missing from its type definitions) */
interface Coverage {
  _setCoverage: (
    coverage: unknown,
    level: number,
    x: number,
    y: number,
    covers: boolean
  ) => void;
}

// a layer never fetches tiles outside its display rects; counted as gaps, they
// would have the blurrier levels drawn under the edge layer's soft blend, so
// they count as covered, and each layer draws as it did before
function coverSkippedTiles(item: OpenSeadragon.TiledImage) {
  const image = item as unknown as Coverage;
  const setCoverage = image._setCoverage;
  image._setCoverage = function (coverage, level, x, y, covers) {
    setCoverage.call(this, coverage, level, x, y, covers || !item.source.tileExists(level, x, y));
  };
}

export interface MapViewerHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  goHome: () => void;
  panTo: (x: number, y: number) => void;
}

export interface MapViewerProps {
  /** Restored print (DZI) */
  tileSources: DeepZoomSource;
  /** The bigger sheet around the print */
  sheet?: Sheet;
  onZoomChange?: (zoom: number) => void;
  onReady?: (viewer: OpenSeadragon.Viewer) => void;
  /** Once, when the first view is drawn at full sharpness */
  onLoaded?: () => void;
  enableKeyboard?: boolean;
  className?: string;
}

const PHONE_MARGINS = { top: 116, bottom: 64, left: 8, right: 8 };
// a phone on its side: the chrome is one compact row at the top
const SHORT_MARGINS = { top: 60, bottom: 52, left: 8, right: 8 };
const WIDE_MARGINS = { top: 84, bottom: 76, left: 24, right: 24 };

/**
 * Where home is for this screen. A phone either way up shows the sheet
 * filling the screen (on a phone, its full height; on its side, its full
 * width): fitted whole, it came out a few hundred pixels across. A tablet
 * held upright fills its height too: fitted whole, the sheet sat in a band
 * with empty desk above and below.
 */
function homeLayout() {
  const narrow = window.innerWidth <= 720;
  const short = window.innerHeight <= 500;
  const upright = window.innerHeight > window.innerWidth;
  return {
    fill: narrow || short || upright,
    margins: narrow ? PHONE_MARGINS : short ? SHORT_MARGINS : WIDE_MARGINS,
  };
}

export const MapViewer = forwardRef<MapViewerHandle, MapViewerProps>(
  (
    { tileSources, sheet, onZoomChange, onReady, onLoaded, enableKeyboard = true, className },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const deskRef = useRef<HTMLDivElement>(null);
    const viewerRef = useRef<OpenSeadragon.Viewer | null>(null);
    const [isReady, setIsReady] = useState(false);

    useEffect(() => {
      if (!containerRef.current) return undefined;

      // keep the whole sheet clear of the floating controls at home
      let layout = homeLayout();
      const viewer = OpenSeadragon({
        element: containerRef.current,
        viewportMargins: layout.margins,
        // the sheet under the print, its edges over it (OSD takes placed sources
        // in an array, which its type definitions don't describe)
        tileSources: sheet
          ? ([
              placed(sheet.under),
              { tileSource: tileSources, x: 0, y: 0, width: 1 },
              placed(sheet.edges),
            ] as unknown as OpenSeadragon.TileSource[])
          : tileSources,
        // the WebGL drawer can't use R2 tiles without a CORS rule, and stalls
        // the GPU reading pixels back; the canvas drawer has neither problem
        drawer: "canvas",
        // a big screen shows a few hundred tiles across the three layers; with
        // OSD's 200 it threw tiles out and fetched them again while in view
        maxImageCacheCount: 600,
        // OSD starts one tile a frame per layer by default: the first view's
        // 170 tiles took two seconds to start even from the browser's cache
        maxTilesPerFrame: 8,
        showNavigationControl: false,
        showNavigator: false,
        showRotationControl: false,
        showHomeControl: false,
        showFullPageControl: false,
        showZoomControl: false,
        // the whole sheet at home (on a phone, its full height); zoom on until a
        // print pixel is one screen pixel
        homeFillsViewer: layout.fill,
        minZoomImageRatio: 0.7,
        maxZoomPixelRatio: MAP.maxZoomPixelRatio,
        visibilityRatio: 0.6,
        animationTime: 1.0,
        springStiffness: 8,
        gestureSettingsMouse: {
          clickToZoom: false,
          dblClickToZoom: true,
          flickEnabled: true,
          pinchToZoom: true,
        },
        gestureSettingsTouch: {
          clickToZoom: false,
          dblClickToZoom: true,
          flickEnabled: true,
          pinchToZoom: true,
        },
        constrainDuringPan: true,
        tabIndex: enableKeyboard ? 0 : -1,
      });

      viewerRef.current = viewer;
      viewer.world.addHandler("add-item", (event) => coverSkippedTiles(event.item));

      // the desk follows the print: where the map's top-left corner is on screen,
      // and how many screen pixels one map width takes (the CSS does the rest)
      const placeDesk = () => {
        const desk = deskRef.current;
        if (!desk) return;
        const origin = viewer.viewport.pixelFromPoint(new OpenSeadragon.Point(0, 0), true);
        const unit = viewer.viewport.deltaPixelsFromPoints(new OpenSeadragon.Point(1, 0), true).x;
        desk.style.setProperty("--ox", `${origin.x}px`);
        desk.style.setProperty("--oy", `${origin.y}px`);
        desk.style.setProperty("--s", String(unit));
        // the whole sheet, for its shadow
        const whole = viewer.world.getHomeBounds();
        const corner = viewer.viewport.pixelFromPoint(whole.getTopLeft(), true);
        desk.style.setProperty("--sx", `${corner.x}px`);
        desk.style.setProperty("--sy", `${corner.y}px`);
        desk.style.setProperty("--sw", `${whole.width * unit}px`);
        desk.style.setProperty("--sh", `${whole.height * unit}px`);
        // how far in we've leaned: 0 at home, 1 at four times closer
        const closer = viewer.viewport.getZoom(true) / viewer.viewport.getHomeZoom();
        desk.style.setProperty(
          "--lean",
          Math.min(Math.max(Math.log2(closer) / 2, 0), 1).toFixed(3)
        );
      };
      viewer.addHandler("update-viewport", placeDesk);
      viewer.addHandler("resize", placeDesk);

      // turning a phone or tablet: take the new shape's margins and fill, and
      // if the reader was still at home, go home again in the new shape (it
      // kept the old zoom, and the lower campus fell off the screen)
      let atHome = true;
      viewer.addHandler("animation-finish", () => {
        atHome = Math.abs(viewer.viewport.getZoom() / viewer.viewport.getHomeZoom() - 1) < 0.02;
      });
      // a frame later: OSD re-pans and re-zooms to the old view after its own
      // resize events, which undid a refit made in them
      viewer.addHandler("after-resize", () => {
        const next = homeLayout();
        if (next.fill !== layout.fill || next.margins !== layout.margins) {
          layout = next;
          viewer.viewport.setMargins(next.margins);
          // set from the options at start, but missing from the type definitions
          (viewer.viewport as unknown as { homeFillsViewer: boolean }).homeFillsViewer = next.fill;
        }
        if (atHome) {
          window.requestAnimationFrame(() => {
            if (viewerRef.current === viewer) viewer.viewport.goHome(true);
          });
        }
      });

      // zooming in heads for the print; zooming out works as before
      viewer.addHandler("canvas-scroll", (event) => {
        if (event.scroll <= 0) return;
        event.preventDefaultAction = true;
        const at = viewer.viewport.pointFromPixel(event.position, false);
        zoomTowardMap(viewer, Math.pow(1.2, event.scroll), at);
      });
      viewer.addHandler("canvas-double-click", (event) => {
        if (event.shift) return;
        event.preventDefaultAction = true;
        zoomTowardMap(viewer, 2, viewer.viewport.pointFromPixel(event.position, false));
      });

      viewer.addHandler("open", () => {
        // zoom glides on a longer, softer curve; panning keeps its own springs,
        // so a drag still follows the finger
        // zoomSpring is real but missing from the type definitions
        const { zoomSpring } = viewer.viewport as unknown as { zoomSpring: OpenSeadragon.Spring };
        zoomSpring.animationTime = 1.6;
        zoomSpring.springStiffness = 5;
        placeDesk();
        setIsReady(true);
        onReady?.(viewer);

        // say when every layer has its first view in full
        const items = Array.from({ length: viewer.world.getItemCount() }, (_, i) =>
          viewer.world.getItemAt(i)
        );
        let told = false;
        const check = () => {
          if (told || !items.every((item) => item.getFullyLoaded())) return;
          told = true;
          items.forEach((item) => item.removeHandler("fully-loaded-change", check));
          onLoaded?.();
        };
        items.forEach((item) => item.addHandler("fully-loaded-change", check));
        check();
      });
      viewer.addHandler("zoom", (event) => onZoomChange?.(event.zoom));
      // r2.dev answers bursts with 429, and OSD then gives the tile up for good,
      // leaving the blurrier level under it on screen: try it again, waiting
      // longer each time (OSD's own retry reaches only a few of a burst)
      let open = true;
      const tries = new WeakMap<OpenSeadragon.Tile, number>();
      // tiles given up on get another round once the reader moves the map,
      // or a blurry patch stayed for the rest of the visit
      const givenUp = new Map<OpenSeadragon.Tile, OpenSeadragon.TiledImage>();
      viewer.addHandler("animation-finish", () => {
        givenUp.forEach((tiledImage, tile) => {
          tries.delete(tile);
          tile.exists = true;
          (tiledImage as unknown as { _needsUpdate: boolean })._needsUpdate = true;
        });
        givenUp.clear();
      });
      viewer.addHandler("tile-load-failed", ({ tile, tiledImage }) => {
        const tried = (tries.get(tile) ?? 0) + 1;
        if (tried > 4) {
          givenUp.set(tile, tiledImage);
          return;
        }
        tries.set(tile, tried);
        window.setTimeout(() => {
          if (!open) return;
          tile.exists = true;
          // OSD's private "look at the tiles again" flag
          (tiledImage as unknown as { _needsUpdate: boolean })._needsUpdate = true;
        }, 1000 * 2 ** (tried - 1));
      });

      return () => {
        open = false;
        viewer.destroy();
        viewerRef.current = null;
      };
    }, [tileSources, sheet, onZoomChange, onReady, onLoaded, enableKeyboard]);

    const handleKeyDown = useCallback(
      (event: KeyboardEvent) => {
        if (!viewerRef.current || !enableKeyboard) return;
        const viewport = viewerRef.current.viewport;
        const panAmount = 0.1;
        const zoomFactor = 1.2;

        switch (event.key) {
          case "ArrowUp":
            event.preventDefault();
            viewport.panBy(new OpenSeadragon.Point(0, -panAmount));
            break;
          case "ArrowDown":
            event.preventDefault();
            viewport.panBy(new OpenSeadragon.Point(0, panAmount));
            break;
          case "ArrowLeft":
            event.preventDefault();
            viewport.panBy(new OpenSeadragon.Point(-panAmount, 0));
            break;
          case "ArrowRight":
            event.preventDefault();
            viewport.panBy(new OpenSeadragon.Point(panAmount, 0));
            break;
          case "+":
          case "=":
            event.preventDefault();
            zoomTowardMap(viewerRef.current, zoomFactor, viewport.getCenter());
            break;
          case "-":
            event.preventDefault();
            viewport.zoomBy(1 / zoomFactor);
            break;
          case "Home":
            event.preventDefault();
            viewport.goHome();
            break;
        }
      },
      [enableKeyboard]
    );

    useEffect(() => {
      if (!enableKeyboard) return undefined;
      const container = containerRef.current;
      if (!container) return undefined;
      container.addEventListener("keydown", handleKeyDown);
      return () => container.removeEventListener("keydown", handleKeyDown);
    }, [handleKeyDown, enableKeyboard]);

    useImperativeHandle(ref, () => ({
      zoomIn: () => {
        const viewer = viewerRef.current;
        if (viewer) zoomTowardMap(viewer, 1.5, viewer.viewport.getCenter());
      },
      zoomOut: () => {
        viewerRef.current?.viewport.zoomBy(1 / 1.5);
      },
      goHome: () => {
        viewerRef.current?.viewport.goHome();
      },
      panTo: (x: number, y: number) => {
        viewerRef.current?.viewport.panTo(new OpenSeadragon.Point(x, y));
      },
    }));

    return (
      <div className={styles.frame}>
        <div ref={deskRef} className={styles.desk} data-shown={isReady} aria-hidden="true">
          <div className={styles.soft} />
          <div className={styles.lamp} />
          <div className={styles.sheetShadow} />
        </div>
        <div
          ref={containerRef}
          className={`${styles.container} ${className ?? ""}`}
          tabIndex={enableKeyboard ? 0 : -1}
          role="application"
          aria-label="Campus map. Drag to move, scroll or use plus and minus to zoom."
          data-ready={isReady}
        />
      </div>
    );
  }
);

MapViewer.displayName = "MapViewer";

export default MapViewer;
