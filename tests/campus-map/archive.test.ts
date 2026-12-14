import { describe, expect, it } from "vitest";
import { archiveYears, glowFor, type MentionsFile } from "@/features/campus-map/lib/archive";

const mentions: MentionsFile = {
  generatedAt: null,
  editions: { "1950": 20, "1951": 1, "1952": 0 },
  places: {
    a: { "1950": { n: 16, stories: [] }, "1951": { n: 1, stories: [] } },
    b: { "1950": { n: 4, stories: [] } },
    c: {},
  },
};

describe("glowFor", () => {
  it("lights each place by its share of the year's busiest, on a square-root scale", () => {
    expect(glowFor(mentions, "1950", ["a", "b", "c"])).toEqual({ a: 1, b: 0.5 });
  });

  it("compares within a year, so a thin year still has a brightest place", () => {
    expect(glowFor(mentions, "1951", ["a", "b"])).toEqual({ a: 1 });
  });

  it("lights nothing in a year nobody is named", () => {
    expect(glowFor(mentions, "1952", ["a", "b"])).toEqual({});
  });
});

describe("archiveYears", () => {
  it("lists the years with editions, oldest first", () => {
    expect(archiveYears(mentions)).toEqual(["1950", "1951"]);
  });
});
