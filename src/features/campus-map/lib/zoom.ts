/** A rectangle in the map's own coordinates (the print is 1 wide). */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How much bare desk may show past the print, as a share of the view. */
const EDGE_ROOM = 0.06;

// One axis. While the print is smaller than the view it stays wholly in sight;
// once it's bigger, the view stays on it, with at most a strip of desk.
function settle(start: number, size: number, lo: number, hi: number): number {
  const room = size * EDGE_ROOM;
  const a = lo - room;
  const b = hi + room - size;
  return Math.min(Math.max(start, Math.min(a, b)), Math.max(a, b));
}

/**
 * The view after zooming in by `factor` at `at`: closer in on that point, then
 * slid back over the print, so zooming in heads for the map, never bare desk.
 */
export function zoomInView(
  view: Box,
  sheet: Box,
  factor: number,
  at: { x: number; y: number }
): Box {
  const width = view.width / factor;
  const height = view.height / factor;
  return {
    x: settle(at.x - (at.x - view.x) / factor, width, sheet.x, sheet.x + sheet.width),
    y: settle(at.y - (at.y - view.y) / factor, height, sheet.y, sheet.y + sheet.height),
    width,
    height,
  };
}
