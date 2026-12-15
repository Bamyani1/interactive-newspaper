import { describe, expect, it } from "vitest";
import { rebuildQuery, suggestionWords } from "@/src/lib/search-suggest";

describe("suggestionWords", () => {
  it("keeps the plain words, without search operators or punctuation", () => {
    expect(suggestionWords('"Gray Chapple" -footbal OR homcoming, 1960 at')).toEqual([
      "gray",
      "chapple",
      "footbal",
      "homcoming",
    ]);
  });
});

describe("rebuildQuery", () => {
  it("swaps a word the archive never uses, keeping quotes and minus signs", () => {
    expect(
      rebuildQuery('"homcoming queen" -Slocomb', [
        { word: "homcoming", own: null, closest: "homecoming", closestArticles: 177 },
        { word: "queen", own: 300, closest: "queens", closestArticles: 40 },
        { word: "slocomb", own: null, closest: "slocum", closestArticles: 197 },
      ])
    ).toBe('"homecoming queen" -slocum');
  });

  it("swaps a rare real word only for a far more common one", () => {
    const chapple = { word: "chapple", own: 3, closest: "chapel", closestArticles: 773 };
    expect(rebuildQuery("gray chapple", [chapple])).toBe("gray chapel");
    expect(rebuildQuery("gray chapple", [{ ...chapple, closestArticles: 40 }])).toBeNull();
  });

  it("offers nothing when no word has a closer spelling", () => {
    expect(
      rebuildQuery("xyzzyq", [{ word: "xyzzyq", own: null, closest: null, closestArticles: null }])
    ).toBeNull();
  });
});
