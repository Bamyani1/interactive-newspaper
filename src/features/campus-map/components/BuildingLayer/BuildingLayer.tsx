"use client";

/**
 * BuildingLayer
 *
 * Each building's drawn outline, laid over the sheet as one invisible SVG
 * pinned to the image, so it pans and zooms with the map. Nothing is drawn on
 * the art: hovering raises a name pennant, and the selected building (or the
 * tour's stop) is picked out by gently dimming the sheet around it. The year
 * slider lights buildings by how often the paper named them; a tour draws its
 * route; a spot-it game takes taps on the sheet itself.
 */

import { useEffect, useState, useCallback, useMemo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import OpenSeadragon from "openseadragon";
import { IMAGE, type Building } from "@/features/campus-map/lib/buildings";
import { spreadApart } from "@/features/campus-map/lib/spread";
import styles from "./BuildingLayer.module.css";

export interface BuildingLayerProps {
  viewer: OpenSeadragon.Viewer;
  buildings: Building[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** How brightly each building glows, 0 to 1, while the year slider is open */
  glow?: Record<string, number> | null;
  /** Stories that year, shown on a tag over each lit building */
  counts?: Record<string, number> | null;
  /** A tour's stops in order, in image pixels, and how far along it is */
  route?: { points: [number, number][]; current: number } | null;
}

/** Something pinned to one point of the sheet that keeps its screen size as the map zooms. */
function Pin({
  viewer,
  x,
  y,
  className,
  children,
}: {
  viewer: OpenSeadragon.Viewer;
  x: number;
  y: number;
  className: string;
  children?: ReactNode;
}) {
  // made once (its class too): a pin only renders once the viewer exists, so
  // always in the browser
  const [el] = useState(() => {
    const div = document.createElement("div");
    div.className = className;
    return div;
  });
  useEffect(() => {
    viewer.addOverlay({
      element: el,
      location: new OpenSeadragon.Point(x / IMAGE.width, y / IMAGE.width),
      placement: OpenSeadragon.Placement.CENTER,
    });
    return () => {
      try {
        viewer.removeOverlay(el);
      } catch {
        /* viewer already destroyed */
      }
    };
  }, [viewer, x, y, el]);
  return createPortal(children, el);
}

/** A gently bowed line from a to b, like a route inked by hand */
function leg([x1, y1]: [number, number], [x2, y2]: [number, number]) {
  const mx = (x1 + x2) / 2 - (y2 - y1) * 0.12;
  const my = (y1 + y2) / 2 + (x2 - x1) * 0.12;
  return `M${x1} ${y1}Q${mx} ${my} ${x2} ${y2}`;
}

interface Pennant {
  id: string;
  x: number;
  y: number;
}

export function BuildingLayer({
  viewer,
  buildings,
  selectedId,
  onSelect,
  glow = null,
  counts = null,
  route = null,
}: BuildingLayerProps) {
  // one overlay element covering the whole sheet, made once (see Pin)
  const [host] = useState(() => {
    const el = document.createElement("div");
    el.className = styles.layer;
    return el;
  });
  const [hovered, setHovered] = useState<string | null>(null);
  const [pennant, setPennant] = useState<Pennant | null>(null);
  // the spotlight stays on its last building while it fades out
  const [spotId, setSpotId] = useState<string | null>(selectedId);
  if (selectedId && selectedId !== spotId) setSpotId(selectedId);

  useEffect(() => {
    viewer.addOverlay({
      element: host,
      location: new OpenSeadragon.Rect(0, 0, 1, IMAGE.height / IMAGE.width),
    });
    return () => {
      try {
        viewer.removeOverlay(host);
      } catch {
        /* viewer already destroyed */
      }
    };
  }, [viewer, host]);

  // neighbouring buildings' counts part on screen instead of stacking
  useEffect(() => {
    if (!counts) return undefined;
    const spread = () => {
      const badges = Array.from(
        viewer.element.querySelectorAll<HTMLElement>(`.${styles.count}`)
      );
      if (badges.length === 0) return;
      const points = badges.map((badge) =>
        viewer.viewport.pixelFromPoint(
          new OpenSeadragon.Point(
            Number(badge.dataset.x) / IMAGE.width,
            Number(badge.dataset.y) / IMAGE.width
          ),
          true
        )
      );
      const gap = Math.max(...badges.map((badge) => badge.offsetWidth)) + 4;
      spreadApart(points, gap).forEach((move, i) => {
        badges[i].style.translate = `${move.x.toFixed(1)}px ${move.y.toFixed(1)}px`;
      });
    };
    viewer.addHandler("update-viewport", spread);
    // the badges reach the page a render after this runs
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(spread);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      viewer.removeHandler("update-viewport", spread);
    };
  }, [viewer, counts]);

  // keep the pennant over the hovered building while the map moves
  const place = useCallback(
    (id: string) => {
      const b = buildings.find((x) => x.id === id);
      if (!b) {
        setPennant(null);
        return;
      }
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

  // placed when hovering starts (hover below), then moved with the map
  const hover = useCallback(
    (id: string) => {
      setHovered(id);
      place(id);
    },
    [place]
  );

  useEffect(() => {
    if (!hovered) return undefined;
    const update = () => place(hovered);
    viewer.addHandler("update-viewport", update);
    return () => {
      viewer.removeHandler("update-viewport", update);
    };
  }, [hovered, place, viewer]);

  // a quick click on an outline selects it; drags still pan the map
  useEffect(() => {
    let releaseClick: (() => void) | null = null;
    // OSD selects on pointerup, so the building's card can open under the
    // finger before the browser's own click for that tap, which then lands
    // on the card (a photo or story). Swallow that one click.
    const swallowNextClick = () => {
      releaseClick?.();
      const stop = (ev: Event) => {
        ev.preventDefault();
        ev.stopPropagation();
        release();
      };
      const release = () => {
        window.removeEventListener("click", stop, true);
        window.removeEventListener("pointerdown", release, true);
        window.clearTimeout(timer);
        releaseClick = null;
      };
      window.addEventListener("click", stop, true);
      // a new press is a new gesture: its click is the reader's
      window.addEventListener("pointerdown", release, true);
      const timer = window.setTimeout(release, 500);
      releaseClick = release;
    };
    const click = (event: OpenSeadragon.CanvasClickEvent) => {
      if (!event.quick) return;
      // OSD captures the pointer, so the event's own target is the canvas
      const e = event.originalEvent as MouseEvent;
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-building]");
      const id = target?.getAttribute("data-building");
      if (!id) return;
      event.preventDefaultAction = true;
      swallowNextClick();
      onSelect(id);
    };
    viewer.addHandler("canvas-click", click);
    return () => {
      viewer.removeHandler("canvas-click", click);
      releaseClick?.();
    };
  }, [viewer, onSelect]);

  // big outlines underneath, so a small building inside one stays clickable
  const layered = useMemo(
    () => [...buildings].sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h),
    [buildings]
  );

  // the pennant shows only while its building is still hovered
  const shown = pennant && pennant.id === hovered ? pennant : null;
  const named = shown ? buildings.find((b) => b.id === shown.id) : null;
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
            {glow &&
              layered.map((b) =>
                glow[b.id] ? (
                  <path
                    key={`glow-${b.id}`}
                    className={styles.glow}
                    d={b.path}
                    style={{ fillOpacity: 0.12 + 0.5 * glow[b.id] }}
                  />
                ) : null
              )}
            {route &&
              route.points.slice(1).map((p, i) => (
                <path
                  key={`leg-${i}`}
                  className={i < route.current ? styles.legDone : styles.leg}
                  d={leg(route.points[i], p)}
                />
              ))}
            {layered.map((b) => (
              <g
                key={b.id}
                className={styles.building}
                data-building={b.id}
                role="button"
                tabIndex={0}
                aria-label={b.name}
                aria-pressed={b.id === selectedId}
                onPointerEnter={() => hover(b.id)}
                onPointerLeave={() => setHovered((h) => (h === b.id ? null : h))}
                onFocus={() => hover(b.id)}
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
      {counts &&
        buildings.map((b) =>
          counts[b.id] ? (
            <Pin
              key={`count-${b.id}`}
              viewer={viewer}
              x={b.box.x + b.box.w / 2}
              y={b.box.y + b.box.h / 2}
              className={styles.countPin}
            >
              <span
                className={styles.count}
                data-x={b.box.x + b.box.w / 2}
                data-y={b.box.y + b.box.h / 2}
              >
                {counts[b.id]}
              </span>
            </Pin>
          ) : null
        )}
      {route &&
        route.points.map(([x, y], i) => (
          <Pin
            key={`stop-${i}`}
            viewer={viewer}
            x={x}
            y={y}
            className={styles.stopPin}
          >
            <span
              className={`${styles.stopDot} ${
                i < route.current ? styles.stopDone : i === route.current ? styles.stopNow : ""
              }`}
            >
              {i + 1}
            </span>
          </Pin>
        ))}
      {named && shown && named.id !== selectedId && (
        <div
          className={styles.pennant}
          style={{ left: shown.x, top: shown.y }}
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
