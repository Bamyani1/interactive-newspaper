import { afterEach, describe, expect, it, vi } from "vitest";
import type { DuplicateCandidate } from "@/src/lib/db";

const { candidates } = vi.hoisted(() => ({ candidates: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn }));
vi.mock("@/src/lib/db", () => ({ queryDuplicateCandidates: candidates }));

import { getHiddenCopyIds, hiddenCopies } from "@/src/lib/duplicate-copies";

const BODY =
  "Professor emeritus John Doe, who founded the Brown Jug in 1922, died Sunday at his home in Delaware after a long illness.";

const story = (overrides: Partial<DuplicateCandidate>): DuplicateCandidate => ({
  id: "x",
  editionDate: "1960-02-24",
  category: "Campus News",
  headline: "'Brown Jug' Founder Dies",
  fullText: `<p>${BODY}</p>`,
  isHero: false,
  isFeatured: false,
  ...overrides,
});

describe("hiddenCopies", () => {
  it("hides the second copy of a story printed twice in one edition", () => {
    expect(hiddenCopies([story({ id: "1960-02-24-52" }), story({ id: "1960-02-24-54" })])).toEqual([
      "1960-02-24-54",
    ]);
  });

  it("keeps the copy with the real headline, as the reader does", () => {
    expect(
      hiddenCopies([
        story({
          id: "1986-01-31-0",
          editionDate: "1986-01-31",
          headline: "Pictured here (L to R) are",
        }),
        story({
          id: "1986-01-31-37",
          editionDate: "1986-01-31",
          headline: "Music Department Presents",
        }),
      ])
    ).toEqual(["1986-01-31-0"]);
  });

  it("never pairs stories from different editions", () => {
    expect(
      hiddenCopies([
        story({ id: "a", editionDate: "1960-02-24" }),
        story({ id: "b", editionDate: "1960-03-02" }),
      ])
    ).toEqual([]);
  });
});

describe("getHiddenCopyIds", () => {
  afterEach(() => {
    candidates.mockReset();
    vi.restoreAllMocks();
  });

  it("reads the candidates and returns the hidden ids", async () => {
    candidates.mockResolvedValue([story({ id: "a" }), story({ id: "b" })]);
    expect(await getHiddenCopyIds()).toEqual(["b"]);
  });

  it("returns none when the database can't be read, so search still works", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    candidates.mockRejectedValue(new Error("timeout"));
    expect(await getHiddenCopyIds()).toEqual([]);
  });
});
