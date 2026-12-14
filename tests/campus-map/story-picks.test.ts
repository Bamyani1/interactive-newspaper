import { describe, expect, it } from "vitest";
import {
  BUILDING_NAMES,
  buildStoriesFile,
  checkVerdict,
  namePattern,
  pickStories,
  type BuildingVerdict,
  type Candidate,
} from "../../scripts/map/story-picks";

const verdict = (over: Partial<BuildingVerdict> = {}): BuildingVerdict => ({
  building_id: "gray-chapel",
  verdict: "about",
  confidence: 0.9,
  reason: "Gray Chapel gets a new organ for its fiftieth year.",
  evidence: "Gray Chapel",
  ...over,
});

const candidate = (
  articleId: string,
  editionDate: string,
  over: Partial<BuildingVerdict> = {}
): Candidate => ({
  articleId,
  editionDate,
  headline: `Story ${articleId}`,
  verdict: verdict(over),
});

describe("namePattern", () => {
  it("matches whole words, any spacing, any case", () => {
    const re = new RegExp(
      namePattern(["Gray Chapel"])
        .replace(/\\m|\\M/g, "\\b")
        .replace(/\\s\+/g, "\\s+"),
      "i"
    );
    expect(re.test("a concert in gray  chapel tonight")).toBe(true);
    expect(re.test("Graychapel")).toBe(false);
  });

  it("escapes regex characters in names", () => {
    expect(namePattern(["St. Mary"])).toBe("\\m(St\\.\\s+Mary)\\M");
  });
});

describe("checkVerdict", () => {
  const text = "The organ in Gray Chapel was rebuilt this summer.";

  it("keeps a verdict whose evidence is in the article", () => {
    expect(checkVerdict(verdict(), ["gray-chapel"], text)).not.toBeNull();
  });

  it("drops a building the article was not matched on", () => {
    expect(
      checkVerdict(verdict({ building_id: "selby-stadium" }), ["gray-chapel"], text)
    ).toBeNull();
  });

  it("drops evidence that is not printed in the article", () => {
    expect(
      checkVerdict(verdict({ evidence: "University Hall" }), ["gray-chapel"], text)
    ).toBeNull();
  });

  it("drops an empty or overlong reason and clamps confidence", () => {
    expect(checkVerdict(verdict({ reason: "ok" }), ["gray-chapel"], text)).toBeNull();
    expect(checkVerdict(verdict({ reason: "x".repeat(201) }), ["gray-chapel"], text)).toBeNull();
    expect(checkVerdict(verdict({ confidence: 4 }), ["gray-chapel"], text)?.confidence).toBe(1);
  });
});

describe("pickStories", () => {
  it("keeps only about and moment, never excluded ids, never untitled stories", () => {
    const picks = pickStories(
      [
        candidate("a", "1960-01-01"),
        candidate("b", "1961-01-01", { verdict: "passing" }),
        candidate("c", "1962-01-01", { verdict: "not_this_building" }),
        candidate("d", "1963-01-01", { verdict: "moment" }),
        candidate("e", "1964-01-01"),
        { ...candidate("f", "1965-01-01"), headline: " " },
      ],
      ["e"]
    );
    expect(picks.map((p) => p.articleId)).toEqual(["a", "d"]);
  });

  it("spreads picks across decades before taking a second from one decade", () => {
    const picks = pickStories(
      [
        candidate("50a", "1950-01-01", { confidence: 0.99 }),
        candidate("50b", "1951-01-01", { confidence: 0.98 }),
        candidate("50c", "1952-01-01", { confidence: 0.97 }),
        candidate("70a", "1975-01-01", { confidence: 0.5 }),
        candidate("90a", "1990-01-01", { verdict: "moment", confidence: 0.9 }),
      ],
      [],
      3
    );
    expect(picks.map((p) => p.articleId)).toEqual(["50a", "70a", "90a"]);
  });

  it("ranks stories about the building above moments when filling", () => {
    const picks = pickStories(
      [
        candidate("m1", "1960-01-01", { verdict: "moment", confidence: 0.99 }),
        candidate("a1", "1961-01-01", { verdict: "about", confidence: 0.6 }),
        candidate("a2", "1962-01-01", { verdict: "about", confidence: 0.7 }),
      ],
      [],
      2
    );
    expect(picks.map((p) => p.articleId)).toEqual(["a1", "a2"]);
  });

  it("caps the list and returns it oldest first", () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      candidate(`s${i}`, `${1950 + i}-06-01`, { confidence: i / 20 })
    );
    const picks = pickStories(many, []);
    expect(picks).toHaveLength(12);
    expect([...picks].map((p) => p.editionDate)).toEqual(
      [...picks].map((p) => p.editionDate).sort()
    );
  });
});

describe("buildStoriesFile", () => {
  it("covers every building and keeps earlier exclusions and photos", () => {
    const photo = {
      articleId: "1988-08-24-1",
      editionDate: "1988-08-24",
      headline: "NC 5: Sports World",
      src: "https://example.test/gray.webp",
      caption: "Gray Chapel",
    };
    const previous = {
      generatedAt: null,
      model: null,
      buildings: { "gray-chapel": { stories: [], excluded: ["x"], photo } },
    };
    const next = buildStoriesFile(
      previous,
      { "gray-chapel": [candidate("x", "1960-01-01"), candidate("y", "1961-01-01")] },
      "claude-haiku-5-5",
      "2026-12-13T00:00:00.000Z"
    );
    expect(Object.keys(next.buildings).sort()).toEqual(Object.keys(BUILDING_NAMES).sort());
    expect(next.buildings["gray-chapel"].excluded).toEqual(["x"]);
    expect(next.buildings["gray-chapel"].photo).toEqual(photo);
    expect(next.buildings["selby-stadium"].photo).toBeNull();
    expect(next.buildings["gray-chapel"].stories.map((s) => s.articleId)).toEqual(["y"]);
    expect(next.model).toBe("claude-haiku-5-5");
  });

  it("with only, picks just those entries and leaves every other list as it was", () => {
    const kept = {
      stories: [
        {
          articleId: "old",
          editionDate: "1955-01-01",
          headline: "Reviewed story",
          kind: "about" as const,
          reason: "Kept from the reviewed run.",
        },
      ],
      excluded: ["gone"],
      photo: null,
    };
    const previous = { generatedAt: null, model: null, buildings: { "gray-chapel": kept } };
    const next = buildStoriesFile(
      previous,
      {
        "gray-chapel": [candidate("new-gc", "1990-01-01")],
        "austin-hall": [candidate("new-a", "1970-01-01", { building_id: "austin-hall" })],
      },
      "claude-haiku-5-5",
      "2026-12-14T00:00:00.000Z",
      ["austin-hall"]
    );
    expect(next.buildings["gray-chapel"]).toEqual(kept);
    expect(next.buildings["austin-hall"].stories.map((s) => s.articleId)).toEqual(["new-a"]);
    expect(next.buildings["beeghly-library"]).toEqual({ stories: [], excluded: [], photo: null });
  });
});
