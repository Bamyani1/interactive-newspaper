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
  flyToBox(viewer, viewportBox(building), insets);
}

/** A box of the sheet in image pixels, padded like a building's, in viewport units */
export function pixelBox(x: number, y: number, w: number, h: number, pad = 0.6) {
  return viewportBox({ box: { x, y, w, h } }, pad);
}

/** Fly the map so a box (viewport units, by its centre) fills the free part of the screen. */
export function flyToBox(
  viewer: OpenSeadragon.Viewer,
  box: { cx: number; cy: number; w: number; h: number },
  insets: Insets = {}
) {
  const vp = viewer.viewport;
  if (!vp) return;
  const size = vp.getContainerSize();
  const { top = 0, right = 0, bottom = 0, left = 0 } = insets;
  const freeW = Math.max(160, size.x - left - right);
  const freeH = Math.max(160, size.y - top - bottom);

  // OSD zoom 1 = the sheet's width fills the container. Stop at ~0.7 device
  // pixels per print pixel (0.35 CSS px on Retina), measured on the loaded print
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  // the print is the sharpest layer (the sheet around it is drawn coarser)
  let printWidth = 0;
  for (let i = 0; i < viewer.world.getItemCount(); i++) {
    printWidth = Math.max(printWidth, viewer.world.getItemAt(i).source.dimensions.x);
  }
  printWidth ||= IMAGE.width;
  const sharpest = (printWidth / size.x) * Math.max(0.35, 0.7 / dpr);
  const zoom = Math.min(
    freeW / (box.w * size.x),
    freeH / (box.h * size.x),
    sharpest,
    vp.getMaxZoom()
  );
  const unitsPerPx = 1 / (zoom * size.x);
  const sheetH = IMAGE.height / IMAGE.width;
  // the drawn outline inside the padded box (viewportBox pads each side by 0.6)
  const halfW = box.w / 2 / 2.2;
  const halfH = box.h / 2 / 2.2;
  const target = {
    x: keepOnSheet(
      box.cx - (left + freeW / 2 - size.x / 2) * unitsPerPx,
      box.cx,
      size.x * unitsPerPx,
      1,
      left * unitsPerPx,
      right * unitsPerPx,
      halfW
    ),
    y: keepOnSheet(
      box.cy - (top + freeH / 2 - size.y / 2) * unitsPerPx,
      box.cy,
      size.y * unitsPerPx,
      sheetH,
      top * unitsPerPx,
      bottom * unitsPerPx,
      halfH
    ),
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

/**
 * One axis of the view's centre, moved so the view shows no blank margin past
 * the sheet's edge, but never so far that any of the building leaves the part
 * of the screen the panels leave free. All values in viewport units.
 *
 * @param center the centre that frames the building in the free area
 * @param at the building's centre
 * @param view how much of the sheet the screen shows on this axis
 * @param sheet the sheet's length on this axis
 * @param near, far how much the panels cover at the start and end of the axis
 * @param half half the building's length on this axis
 */
export function keepOnSheet(
  center: number,
  at: number,
  view: number,
  sheet: number,
  near = 0,
  far = 0,
  half = 0
): number {
  // the whole sheet fits: leave it centred where the free area puts it
  if (view >= sheet) return center;
  const c = Math.min(Math.max(center, view / 2), sheet - view / 2);
  // keep the whole building inside the free area, with a little room to spare
  const margin = half + Math.max(0, view - near - far) * 0.05;
  // the building sits at (at - c + view / 2) from the view's start; keep that
  // between near + margin and view - far - margin
  const lo = at - view / 2 + far + margin;
  const hi = at + view / 2 - near - margin;
  // too little room (a phone's thin strip of map): keep it framed, blank edge or not
  return lo <= hi ? Math.min(Math.max(c, lo), hi) : center;
}

/** Stop a flight in progress, e.g. when the reader grabs the map. */
export function cancelFlight() {
  flight?.kill();
  flight = null;
}
