import { describe, expect, it } from "vitest";
import { keepOnSheet } from "@/features/campus-map/lib/focus";

describe("keepOnSheet", () => {
  it("leaves the centre alone when the view is inside the sheet", () => {
    expect(keepOnSheet(0.5, 0.5, 0.2, 1)).toBe(0.5);
  });

  it("pulls a view that runs past the sheet's edge back onto it", () => {
    // a building near the right edge, framed left of a panel covering 0.06:
    // the blank strip goes: the building still clears the panel
    expect(keepOnSheet(0.96, 0.93, 0.2, 1, 0, 0.06)).toBeCloseTo(0.9);
    expect(keepOnSheet(0.6, 0.62, 0.2, 1, 0, 0.06)).toBeCloseTo(0.6);
    expect(keepOnSheet(0.04, 0.05, 0.2, 1)).toBeCloseTo(0.1);
  });

  it("never pushes the building under the panel to fill the edge", () => {
    // the panel covers most of the view: filling the edge would hide the building
    const c = keepOnSheet(1.05, 0.99, 0.2, 1, 0, 0.15);
    const fromStart = 0.99 - c + 0.1;
    expect(fromStart).toBeLessThanOrEqual(0.2 - 0.15);
  });

  it("keeps a building in a phone's thin strip above the tour sheet", () => {
    // 790px of screen: the header covers 120, the sheet 547, a building near the sheet's bottom edge
    const [view, near, far, at] = [0.79, 0.12, 0.547, 0.65];
    const half = 0.035;
    const c = keepOnSheet(at + 0.2135, at, view, 0.69, near, far, half);
    const fromStart = at - c + view / 2;
    expect(fromStart - half).toBeGreaterThanOrEqual(near);
    expect(fromStart + half).toBeLessThanOrEqual(view - far);
  });

  it("keeps the building framed when the free area is too small to also fill the edge", () => {
    expect(keepOnSheet(0.95, 0.98, 0.2, 1, 0.09, 0.09, 0.05)).toBe(0.95);
  });

  it("keeps a sheet smaller than the view where the free area puts it", () => {
    expect(keepOnSheet(0.3, 0.3, 1.4, 1)).toBe(0.3);
  });
});
