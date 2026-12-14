import { describe, it, expect } from "vitest";
import { zoomInView } from "@/features/campus-map/lib/zoom";

const sheet = { x: 0, y: 0, width: 1, height: 0.69 };

describe("zoomInView", () => {
  it("zooms in on the point asked for when the print is all around it", () => {
    const view = { x: 0.2, y: 0.1, width: 0.5, height: 0.3 };
    const next = zoomInView(view, sheet, 2, { x: 0.45, y: 0.25 });
    expect(next.width).toBeCloseTo(0.25);
    expect(next.height).toBeCloseTo(0.15);
    // the point keeps its place in the view
    expect((0.45 - next.x) / next.width).toBeCloseTo((0.45 - view.x) / view.width);
    expect((0.25 - next.y) / next.height).toBeCloseTo((0.25 - view.y) / view.height);
  });

  it("heads for the print when asked to zoom in on bare desk", () => {
    const view = { x: -1, y: -0.6, width: 3, height: 1.8 };
    const next = zoomInView(view, sheet, 2, { x: -0.9, y: -0.5 });
    // the print stays wholly in sight
    expect(next.x).toBeLessThanOrEqual(0);
    expect(next.y).toBeLessThanOrEqual(0);
    expect(next.x + next.width).toBeGreaterThanOrEqual(1);
    expect(next.y + next.height).toBeGreaterThanOrEqual(0.69);
  });

  it("keeps a close view on the print, with at most a strip of desk", () => {
    const view = { x: -0.2, y: 0.2, width: 0.4, height: 0.24 };
    const next = zoomInView(view, sheet, 2, { x: -0.15, y: 0.3 });
    expect(next.x).toBeGreaterThanOrEqual(-next.width * 0.06 - 1e-9);
  });
});
