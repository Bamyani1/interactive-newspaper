import { describe, it, expect } from "vitest";
import { spreadApart } from "@/features/campus-map/lib/spread";

const apart = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

describe("spreadApart", () => {
  it("leaves badges that don't touch where they are", () => {
    expect(
      spreadApart(
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        32
      )
    ).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ]);
  });

  it("parts overlapping badges until they clear each other", () => {
    const points = [
      { x: 100, y: 100 },
      { x: 110, y: 104 },
      { x: 100, y: 100 },
      { x: 300, y: 300 },
    ];
    const moves = spreadApart(points, 32);
    const placed = points.map((p, i) => ({ x: p.x + moves[i].x, y: p.y + moves[i].y }));
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        expect(apart(placed[i], placed[j])).toBeGreaterThanOrEqual(31);
      }
    }
    // the one far away never moves
    expect(moves[3]).toEqual({ x: 0, y: 0 });
    // and no badge wanders far from its building
    for (const m of moves) expect(Math.hypot(m.x, m.y)).toBeLessThan(40);
  });
});
