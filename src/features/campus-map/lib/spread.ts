export interface ScreenPoint {
  x: number;
  y: number;
}

/**
 * How far to move each badge, in screen pixels, so no two sit closer than
 * `gap` centre to centre. Neighbouring buildings' counts sat on top of each
 * other at home ("14" under "45"). Each overlapping pair is pushed apart
 * along the line between them, a few passes over; once zoomed in far
 * enough, nothing overlaps and nothing moves.
 */
export function spreadApart(points: ScreenPoint[], gap: number): ScreenPoint[] {
  const at = points.map((p) => ({ x: p.x, y: p.y }));
  for (let pass = 0; pass < 24; pass++) {
    let moved = false;
    for (let i = 0; i < at.length; i++) {
      for (let j = i + 1; j < at.length; j++) {
        const dx = at[j].x - at[i].x;
        const dy = at[j].y - at[i].y;
        const d = Math.hypot(dx, dy);
        if (d >= gap - 0.5) continue;
        // two on the same spot part vertically
        const ux = d > 0 ? dx / d : 0;
        const uy = d > 0 ? dy / d : 1;
        const push = (gap - d) / 2;
        at[i].x -= ux * push;
        at[i].y -= uy * push;
        at[j].x += ux * push;
        at[j].y += uy * push;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return at.map((p, k) => ({ x: p.x - points[k].x, y: p.y - points[k].y }));
}
