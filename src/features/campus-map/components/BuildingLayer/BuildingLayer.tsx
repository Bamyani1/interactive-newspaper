"use client";

/**
 * BuildingLayer
 *
 * Each building's drawn outline, laid over the sheet as one invisible SVG
 * pinned to the image, so it pans and zooms with the map. Nothing is drawn on
 * the art: hovering raises a name pennant, and the selected building (or the
 * tour's stop) is picked out by gently dimming the sheet around it.
 */

import { useEffect, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import OpenSeadragon from "openseadragon";
import { IMAGE, type Building } from "@/features/campus-map/lib/buildings";
import styles from "./BuildingLayer.module.css";

export interface BuildingLayerProps {
  viewer: OpenSeadragon.Viewer;
  buildings: Building[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

interface Pennant {
  id: string;
  x: number;
  y: number;
}

export function BuildingLayer({ viewer, buildings, selectedId, onSelect }: BuildingLayerProps) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [pennant, setPennant] = useState<Pennant | null>(null);
  // the spotlight stays on its last building while it fades out
  const [spotId, setSpotId] = useState<string | null>(selectedId);
  if (selectedId && selectedId !== spotId) setSpotId(selectedId);

  // one overlay element covering the whole sheet
  useEffect(() => {
    const el = document.createElement("div");
    el.className = styles.layer;
    viewer.addOverlay({
      element: el,
      location: new OpenSeadragon.Rect(0, 0, 1, IMAGE.height / IMAGE.width),
    });
    setHost(el);
    return () => {
      try {
        viewer.removeOverlay(el);
      } catch {
        /* viewer already destroyed */
      }
    };
  }, [viewer]);

  // keep the pennant over the hovered building while the map moves
  const place = useCallback(
    (id: string | null) => {
      if (!id) return setPennant(null);
      const b = buildings.find((x) => x.id === id);
      if (!b) return setPennant(null);
      const top = new OpenSeadragon.Point(
        (b.box.x + b.box.w / 2) / IMAGE.width,
        b.box.y / IMAGE.width
      );
      const px = viewer.viewport.pixelFromPoint(top, true);
      const r = viewer.container.getBoundingClientRect();
      setPennant({ id, x: r.left + px.x, y: r.top + px.y });
    },
    [buildings, viewer]
  );

  useEffect(() => {
    place(hovered);
    if (!hovered) return;
    const update = () => place(hovered);
    viewer.addHandler("update-viewport", update);
    return () => {
      viewer.removeHandler("update-viewport", update);
    };
  }, [hovered, place, viewer]);

  // a quick click on an outline selects it; drags still pan the map
  useEffect(() => {
    const click = (event: OpenSeadragon.CanvasClickEvent) => {
      if (!event.quick) return;
      // OSD captures the pointer, so the event's own target is the canvas
      const e = event.originalEvent as MouseEvent;
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-building]");
      const id = target?.getAttribute("data-building");
      if (!id) return;
      event.preventDefaultAction = true;
      onSelect(id);
    };
    viewer.addHandler("canvas-click", click);
    return () => {
      viewer.removeHandler("canvas-click", click);
    };
  }, [viewer, onSelect]);

  const named = pennant ? buildings.find((b) => b.id === pennant.id) : null;
  const spot = spotId ? buildings.find((b) => b.id === spotId) : null;

  return (
    <>
      {host &&
        createPortal(
          <svg
            className={styles.svg}
            viewBox={`0 0 ${IMAGE.width} ${IMAGE.height}`}
            preserveAspectRatio="none"
            aria-label="Buildings"
          >
            {spot && (
              <>
                <defs>
                  <radialGradient
                    id="building-spot"
                    gradientUnits="userSpaceOnUse"
                    cx="0"
                    cy="0"
                    r="1"
                    gradientTransform={`translate(${spot.box.x + spot.box.w / 2} ${
                      spot.box.y + spot.box.h / 2
                    }) scale(${Math.max(spot.box.w, 320) * 0.95} ${Math.max(spot.box.h, 280) * 0.95})`}
                  >
                    <stop offset="0.6" className={styles.spotClear} />
                    <stop offset="1" className={styles.spotDim} />
                  </radialGradient>
                </defs>
                <rect
                  className={`${styles.spot} ${selectedId === spotId ? styles.spotOn : ""}`}
                  width={IMAGE.width}
                  height={IMAGE.height}
                  fill="url(#building-spot)"
                />
              </>
            )}
            {buildings.map((b) => (
              <g
                key={b.id}
                className={styles.building}
                data-building={b.id}
                role="button"
                tabIndex={0}
                aria-label={b.name}
                aria-pressed={b.id === selectedId}
                onPointerEnter={() => setHovered(b.id)}
                onPointerLeave={() => setHovered((h) => (h === b.id ? null : h))}
                onFocus={() => setHovered(b.id)}
                onBlur={() => setHovered((h) => (h === b.id ? null : h))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelect(b.id);
                  }
                }}
              >
                <path className={styles.hit} d={b.path} />
              </g>
            ))}
          </svg>,
          host
        )}
      {named && pennant && named.id !== selectedId && (
        <div
          className={styles.pennant}
          style={{ left: pennant.x, top: pennant.y }}
          aria-hidden="true"
        >
          <div className={styles.pennantFace}>
            <span className={styles.pennantName}>{named.name}</span>
            {named.yearBuilt && <span className={styles.pennantYear}>{named.yearBuilt}</span>}
          </div>
        </div>
      )}
    </>
  );
}

export default BuildingLayer;
