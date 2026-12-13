"use client";

/**
 * MapViewer
 *
 * Deep-zoom viewer for the 1936 map. Two layers: the restored print, and the
 * original scan above it, faded in when `showOriginal` is set (its tiles load
 * only once it is shown).
 */

import { useEffect, useRef, useCallback, useState, forwardRef, useImperativeHandle } from "react";
import OpenSeadragon from "openseadragon";
import styles from "./MapViewer.module.css";
import { MAP } from "@/features/campus-map/lib/constants";
import type { DeepZoomSource } from "@/features/campus-map/lib/tiles";

export interface MapViewerHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  goHome: () => void;
  panTo: (x: number, y: number) => void;
}

export interface MapViewerProps {
  /** Restored print (DZI) */
  tileSources: DeepZoomSource;
  /** Original scan (DZI), shown over the restored print on request */
  originalSource?: DeepZoomSource;
  showOriginal?: boolean;
  onZoomChange?: (zoom: number) => void;
  onReady?: (viewer: OpenSeadragon.Viewer) => void;
  enableKeyboard?: boolean;
  className?: string;
}

const FADE_MS = 450;

export const MapViewer = forwardRef<MapViewerHandle, MapViewerProps>(
  (
    {
      tileSources,
      originalSource,
      showOriginal = false,
      onZoomChange,
      onReady,
      enableKeyboard = true,
      className,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const viewerRef = useRef<OpenSeadragon.Viewer | null>(null);
    const [isReady, setIsReady] = useState(false);

    useEffect(() => {
      if (!containerRef.current) return;

      // keep the whole sheet clear of the floating controls at home
      const narrow = window.innerWidth <= 720;
      const viewer = OpenSeadragon({
        element: containerRef.current,
        viewportMargins: narrow
          ? { top: 116, bottom: 64, left: 8, right: 8 }
          : { top: 84, bottom: 76, left: 24, right: 24 },
        tileSources,
        // the WebGL drawer can't use R2 tiles without a CORS rule, and stalls
        // the GPU reading pixels back; the canvas drawer has neither problem
        drawer: "canvas",
        showNavigationControl: false,
        showNavigator: false,
        showRotationControl: false,
        showHomeControl: false,
        showFullPageControl: false,
        showZoomControl: false,
        // the whole sheet at home (on a phone, its full height); zoom on until a
        // print pixel is one screen pixel
        homeFillsViewer: narrow,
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

      viewer.addHandler("open", () => {
        const ready = () => {
          setIsReady(true);
          onReady?.(viewer);
        };
        if (!originalSource || viewer.world.getItemCount() > 1) return ready();
        viewer.addTiledImage({
          tileSource: originalSource,
          opacity: 0,
          success: ready,
          error: ready,
        });
      });
      viewer.addHandler("zoom", (event) => onZoomChange?.(event.zoom));
      viewer.addHandler("tile-load-failed", (event: OpenSeadragon.TileEvent) => {
        // @ts-expect-error - preventDefaultAction exists at runtime but not in type definitions
        event.preventDefaultAction = true;
      });

      return () => {
        viewer.destroy();
        viewerRef.current = null;
      };
    }, [tileSources, originalSource, onZoomChange, onReady, enableKeyboard]);

    // Cross-fade the original scan in and out.
    useEffect(() => {
      const viewer = viewerRef.current;
      if (!viewer || !isReady || !originalSource) return;
      const item = viewer.world.getItemAt(1);
      if (!item) return;
      // the scan has fewer pixels than the print: while it shows, stop at its own 1:1
      const printWidth = viewer.world.getItemAt(0)?.source.dimensions.x ?? 0;
      const scanShare = printWidth ? Math.min(1, item.source.dimensions.x / printWidth) : 1;
      viewer.viewport.setMaxZoomPixelRatio(MAP.maxZoomPixelRatio * (showOriginal ? scanShare : 1));
      const from = item.getOpacity();
      const to = showOriginal ? 1 : 0;
      const start = performance.now();
      let frame = 0;
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / FADE_MS);
        item.setOpacity(from + (to - from) * t * t * (3 - 2 * t));
        if (t < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
      return () => cancelAnimationFrame(frame);
    }, [showOriginal, isReady, originalSource]);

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
            viewport.zoomBy(zoomFactor);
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
      if (!enableKeyboard) return;
      const container = containerRef.current;
      if (!container) return;
      container.addEventListener("keydown", handleKeyDown);
      return () => container.removeEventListener("keydown", handleKeyDown);
    }, [handleKeyDown, enableKeyboard]);

    useImperativeHandle(ref, () => ({
      zoomIn: () => {
        viewerRef.current?.viewport.zoomBy(1.5);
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
      <div
        ref={containerRef}
        className={`${styles.container} ${className ?? ""}`}
        tabIndex={enableKeyboard ? 0 : -1}
        role="application"
        aria-label="Campus map. Drag to move, scroll or use plus and minus to zoom."
        data-ready={isReady}
      />
    );
  }
);

MapViewer.displayName = "MapViewer";

export default MapViewer;
