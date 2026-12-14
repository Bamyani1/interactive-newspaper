import { describe, expect, it, beforeEach } from "vitest";
import { BUILDING_BY_ID, IMAGE } from "@/features/campus-map/lib/buildings";
import {
  TOURS,
  isRight,
  readPassport,
  scoreOf,
  spotHit,
  stampPassport,
  stopPoint,
  type Game,
} from "@/features/campus-map/lib/tours";

const year: Game = { type: "year", question: "When?", options: [1833, 1842], answer: 1833, explain: "" };
const pick: Game = { type: "pick", question: "Which?", options: ["a", "b", "c"], answer: 2, explain: "" };
const tf: Game = { type: "truefalse", statement: "It flows.", answer: false, explain: "" };
const spot: Game = { type: "spot", question: "Find it", target: { x: 1000, y: 2000, r: 300 }, explain: "" };

describe("tour games", () => {
  it("checks a choice against the answer", () => {
    expect(isRight(year, 1833)).toBe(true);
    expect(isRight(year, 1842)).toBe(false);
    expect(isRight(pick, 2)).toBe(true);
    expect(isRight(tf, false)).toBe(true);
    expect(isRight(tf, true)).toBe(false);
    expect(isRight(spot, 0)).toBe(false);
  });

  it("finds a spot-it target only within its radius", () => {
    expect(spotHit(spot, 1000, 2000)).toBe(true);
    expect(spotHit(spot, 1290, 2000)).toBe(true);
    expect(spotHit(spot, 1250, 2250)).toBe(false);
    expect(spotHit(year, 1000, 2000)).toBe(false);
  });

  it("scores one point a game played right", () => {
    expect(scoreOf({ 0: { correct: true }, 1: { correct: false }, 3: { correct: true } })).toBe(2);
  });
});

describe("passport", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the best score and the day a tour was first stamped", () => {
    stampPassport("founding-walk", 2, 5, "2026-12-13");
    stampPassport("founding-walk", 4, 5, "2026-12-14");
    stampPassport("founding-walk", 1, 5, "2026-12-15");
    expect(readPassport()).toEqual({ "founding-walk": { score: 4, of: 5, at: "2026-12-13" } });
  });

  it("reads a broken passport as empty", () => {
    localStorage.setItem("campus-map-passport", "{not json");
    expect(readPassport()).toEqual({});
  });
});

// The tours are written by hand from the archive: catch slips before they ship.
describe("tour data", () => {
  it("has tours, each with stops", () => {
    expect(TOURS.length).toBeGreaterThan(0);
    for (const t of TOURS) {
      expect(t.stops.length, t.id).toBeGreaterThanOrEqual(3);
      expect(t.title && t.blurb && t.stamp, t.id).toBeTruthy();
    }
  });

  it("puts every stop on a place drawn on the map", () => {
    for (const t of TOURS)
      for (const s of t.stops) {
        expect(BUILDING_BY_ID.has(s.placeId), `${t.id}: ${s.placeId}`).toBe(true);
        expect(stopPoint(s), `${t.id}: ${s.placeId}`).not.toBeNull();
      }
  });

  it("gives every game an answer it can be won with", () => {
    for (const t of TOURS)
      for (const [i, s] of t.stops.entries()) {
        const g = s.game;
        const where = `${t.id} stop ${i + 1}`;
        if (g.type === "year") expect(g.options, where).toContain(g.answer);
        if (g.type === "pick") expect(g.options[g.answer], where).toBeDefined();
        if (g.type === "truefalse") expect(typeof g.answer, where).toBe("boolean");
        if (g.type === "spot") {
          expect(g.target.x, where).toBeGreaterThan(0);
          expect(g.target.x, where).toBeLessThan(IMAGE.width);
          expect(g.target.y, where).toBeGreaterThan(0);
          expect(g.target.y, where).toBeLessThan(IMAGE.height);
          expect(g.target.r, where).toBeGreaterThanOrEqual(200);
        }
        expect(g.explain, where).toBeTruthy();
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
