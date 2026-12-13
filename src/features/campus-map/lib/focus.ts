/**
 * Fly the map to a building, framing it inside whatever part of the screen
 * the panels leave free.
 */
import type OpenSeadragon from "openseadragon";
import { gsap } from "gsap";
import { IMAGE, viewportBox, type Building } from "./buildings";

export interface Insets {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

let flight: gsap.core.Tween | null = null;

export function flyToBuilding(
  viewer: OpenSeadragon.Viewer,
  building: Building,
  insets: Insets = {}
) {
  const vp = viewer.viewport;
  if (!vp) return;
  const size = vp.getContainerSize();
  const { top = 0, right = 0, bottom = 0, left = 0 } = insets;
  const freeW = Math.max(160, size.x - left - right);
  const freeH = Math.max(160, size.y - top - bottom);
  const box = viewportBox(building);

  // OSD zoom 1 = the sheet's width fills the container. Stop at ~0.7 device
  // pixels per print pixel (0.35 CSS px on Retina), measured on the loaded print
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const printWidth = viewer.world.getItemAt(0)?.source.dimensions.x ?? IMAGE.width;
  const sharpest = (printWidth / size.x) * Math.max(0.35, 0.7 / dpr);
  const zoom = Math.min(
    freeW / (box.w * size.x),
    freeH / (box.h * size.x),
    sharpest,
    vp.getMaxZoom()
  );
  const unitsPerPx = 1 / (zoom * size.x);
  const target = {
    x: box.cx - (left + freeW / 2 - size.x / 2) * unitsPerPx,
    y: box.cy - (top + freeH / 2 - size.y / 2) * unitsPerPx,
    z: Math.log(zoom),
  };

  const center = vp.getCenter(true);
  const now = { x: center.x, y: center.y, z: Math.log(vp.getZoom(true)) };
  const still =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  flight?.kill();
  const apply = () => {
    // OSD only reads x and y here; a plain object keeps this module server-safe
    vp.panTo({ x: now.x, y: now.y } as OpenSeadragon.Point, true);
    vp.zoomTo(Math.exp(now.z), undefined, true);
  };
  if (still) {
    Object.assign(now, target);
    apply();
    return;
  }
  const travel =
    Math.hypot(target.x - now.x, target.y - now.y) * Math.exp(Math.min(now.z, target.z));
  flight = gsap.to(now, {
    ...target,
    duration: Math.min(2.2, 0.9 + travel * 0.25 + Math.abs(target.z - now.z) * 0.15),
    ease: "power2.inOut",
    onUpdate: apply,
    onComplete: () => {
      flight = null;
    },
  });
}

/** Stop a flight in progress, e.g. when the reader grabs the map. */
export function cancelFlight() {
  flight?.kill();
  flight = null;
}
