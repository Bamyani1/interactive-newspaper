import { describe, it, expect } from "vitest";
import { markdownToPlainText } from "@/features/ask-archive/lib/plain-text";

describe("markdownToPlainText", () => {
  it("drops the Markdown a reader would otherwise paste", () => {
    const answer = [
      "## Campus life in 1968",
      "",
      "The paper covered **three protests** and *one* sit-in [1].",
      "",
      "* Vietnam teach-ins [2]",
      "- Dorm hours [3]",
      "",
      "![Students on the lawn](https://example.com/a.jpg)",
      "",
      "> A quoted line",
      "",
      "See [the edition](https://example.com/e) for more.",
    ].join("\n");

    expect(markdownToPlainText(answer)).toBe(
      [
        "Campus life in 1968",
        "",
        "The paper covered three protests and one sit-in [1].",
        "",
        "- Vietnam teach-ins [2]",
        "- Dorm hours [3]",
        "",
        "A quoted line",
        "",
        "See the edition for more.",
      ].join("\n")
    );
  });

  it("leaves citations, prices and multiplication alone", () => {
    expect(markdownToPlainText("Tuition was $1,600 [1][2], 2 * 3 seats.")).toBe(
      "Tuition was $1,600 [1][2], 2 * 3 seats."
    );
  });
});
