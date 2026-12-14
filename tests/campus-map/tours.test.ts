import { describe, expect, it } from "vitest";
import { BUILDING_BY_ID } from "@/features/campus-map/lib/buildings";
import { TOURS, stopPoint } from "@/features/campus-map/lib/tours";

// The tours are written by hand from the archive: catch slips before they ship.
describe("tour data", () => {
  it("has tours, each with stops", () => {
    expect(TOURS.length).toBeGreaterThan(0);
    for (const t of TOURS) {
      expect(t.stops.length, t.id).toBeGreaterThanOrEqual(3);
      expect(t.title && t.blurb, t.id).toBeTruthy();
    }
  });

  it("puts every stop on a place drawn on the map", () => {
    for (const t of TOURS)
      for (const s of t.stops) {
        expect(BUILDING_BY_ID.has(s.placeId), `${t.id}: ${s.placeId}`).toBe(true);
        expect(stopPoint(s), `${t.id}: ${s.placeId}`).not.toBeNull();
      }
  });

  it("keeps quotes short and dated", () => {
    for (const t of TOURS)
      for (const s of t.stops) {
        if (!s.clip) continue;
        expect(s.clip.quote.split(/\s+/).length, s.clip.articleId).toBeLessThanOrEqual(40);
        expect(s.clip.editionDate, s.clip.articleId).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(s.clip.articleId.startsWith(s.clip.editionDate), s.clip.articleId).toBe(true);
      }
  });
});
