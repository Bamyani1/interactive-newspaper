import { describe, expect, it } from "vitest";
import {
  flattenCitations,
  linkCitations,
  orderSourcesByCitation,
} from "@/src/features/ask-archive/lib/citations";

const sources = ["1955-03-01-1", "1960-02-02-2", "1970-01-01-3"].map((id) => ({ id }));

describe("orderSourcesByCitation", () => {
  it("numbers sources by first citation, then lists the rest", () => {
    const answer = "Later [1970-01-01-3]. Earlier [1955-03-01-1, 1970-01-01-3].";
    expect(orderSourcesByCitation(sources, answer).map((s) => s.id)).toEqual([
      "1970-01-01-3",
      "1955-03-01-1",
      "1960-02-02-2",
    ]);
  });

  it("keeps the list as it came when nothing in it is cited by id", () => {
    expect(orderSourcesByCitation(sources, "Old style [Source 2].")).toBe(sources);
    expect(orderSourcesByCitation(sources, "Unknown [1999-01-01-9].")).toBe(sources);
  });
});

describe("answer notes", () => {
  it("renders the archive note as a labelled chip, and as plain text on the clipboard", () => {
    const text = "The archive holds 30 issues. [archive] It was $1,600. [1960-02-02-2]";
    const index = new Map([["1960-02-02-2", 1]]);

    expect(linkCitations(text, "t1", index)).toBe(
      "The archive holds 30 issues.\u00a0[archive](#ask-note-archive) It was $1,600.\u00a0[[1]](#ask-source-t1-1)"
    );
    expect(flattenCitations(text, index)).toBe(
      "The archive holds 30 issues. [archive] It was $1,600. [1]"
    );
  });
});
