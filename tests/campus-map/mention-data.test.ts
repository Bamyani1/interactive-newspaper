import { describe, expect, it } from "vitest";
import {
  buildMentions,
  buildPhotos,
  masked,
  mentionNames,
  nameRegex,
  type MatchedArticle,
} from "../../scripts/map/mention-data";

function article(id: string, headline: string, inHeadline = false, photos: [string, string][] = []): MatchedArticle {
  return {
    id,
    edition_date: id.slice(0, 10),
    headline,
    in_headline: inHeadline,
    image_urls: photos.map((p) => p[0]),
    image_captions: photos.map((p) => p[1]),
  };
}

describe("nameRegex", () => {
  it("matches whole words in any case and spacing", () => {
    const re = nameRegex(["Gray Chapel"]);
    expect(re.test("in GRAY   chapel tonight")).toBe(true);
    expect(re.test("Graychapel")).toBe(false);
    expect(re.test("Gray Chapels")).toBe(false);
  });
});

describe("masked", () => {
  it("keeps Branch Rickey the man apart from the arena and award named for him", () => {
    const re = nameRegex(mentionNames("branch-rickey-field"));
    expect(re.test(masked("branch-rickey-field", "Game tonight in Branch Rickey Arena"))).toBe(false);
    expect(re.test(masked("branch-rickey-field", "the Branch Rickey Award winner"))).toBe(false);
    expect(re.test(masked("branch-rickey-field", "Branch Rickey, class of 1904"))).toBe(true);
    expect(masked("gray-chapel", "Branch Rickey Arena")).toBe("Branch Rickey Arena");
  });
});

describe("buildMentions", () => {
  it("counts every story a year but lists a few, headline mentions first, oldest first", () => {
    const file = buildMentions(
      { "1980": 3 },
      {
        x: [
          article("1980-01-01-1", "Body only one"),
          article("1980-02-01-1", "In the headline", true),
          article("1980-03-01-1", "Body only two"),
          article("1980-04-01-1", "ab"),
        ],
      },
      "now",
      2
    );
    expect(file.places.x["1980"].n).toBe(4);
    expect(file.places.x["1980"].stories.map((s) => s.headline)).toEqual([
      "Body only one",
      "In the headline",
    ]);
  });
});

describe("buildPhotos", () => {
  it("keeps captioned photos that name the place, once each, minus the excluded", () => {
    const file = buildPhotos(
      { generatedAt: null, places: { "gray-chapel": { photos: [], excluded: ["c.webp"] } } },
      {
        "gray-chapel": [
          article("1990-01-01-1", "Later", false, [["b.webp", "Gray Chapel at night"]]),
          article("1960-01-01-1", "Earlier", false, [
            ["a.webp", "Inside Gray Chapel"],
            ["c.webp", "Gray Chapel again"],
            ["d.webp", "A dog on the lawn"],
          ]),
          article("1991-01-01-1", "Reprint", false, [["a.webp", "Gray Chapel inside"]]),
        ],
      },
      { "gray-chapel": ["Gray Chapel"] },
      "now"
    );
    const place = file.places["gray-chapel"];
    expect(place.photos.map((p) => p.src)).toEqual(["a.webp", "b.webp"]);
    expect(place.excluded).toEqual(["c.webp"]);
  });
});
