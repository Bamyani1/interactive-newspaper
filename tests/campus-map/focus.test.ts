import { describe, expect, it } from "vitest";
import { keepOnSheet } from "@/features/campus-map/lib/focus";

describe("keepOnSheet", () => {
  it("leaves the centre alone when the view is inside the sheet", () => {
    expect(keepOnSheet(0.5, 0.5, 0.2, 1)).toBe(0.5);
  });

  it("pulls a view that runs past the sheet's edge back onto it", () => {
    // a building near the right edge, framed left of a panel covering 0.06:
    // the blank strip shrinks from 0.06 to 0.01, the rest is the building's margin
    expect(keepOnSheet(0.96, 0.93, 0.2, 1, 0, 0.06)).toBeCloseTo(0.91);
    expect(keepOnSheet(0.6, 0.62, 0.2, 1, 0, 0.06)).toBeCloseTo(0.6);
    expect(keepOnSheet(0.04, 0.05, 0.2, 1)).toBeCloseTo(0.1);
  });

  it("never pushes the building under the panel to fill the edge", () => {
    // the panel covers most of the view: filling the edge would hide the building
    const c = keepOnSheet(1.05, 0.99, 0.2, 1, 0, 0.15);
    const fromStart = 0.99 - c + 0.1;
    expect(fromStart).toBeLessThanOrEqual(0.2 - 0.15 - 0.02 + 1e-9);
  });

  it("keeps a sheet smaller than the view where the free area puts it", () => {
    expect(keepOnSheet(0.3, 0.3, 1.4, 1)).toBe(0.3);
  });
});
