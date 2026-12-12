import { describe, expect, it } from "vitest";
import { groundAgentAnswer } from "@/src/lib/answer-grounding";

interface TestArticle {
  id: string;
  headline: string;
  editionDate: string;
  imageUrls: string[];
  imageCaptions: string[];
}

function article(overrides: Partial<TestArticle> = {}): TestArticle {
  return {
    id: "1960-01-07-0",
    editionDate: "1960-01-07",
    headline: "Grounded headline",
    imageUrls: ["https://archive.example/Page 1.webp"],
    imageCaptions: ["Verified printed caption"],
    ...overrides,
  };
}

const lookupOf = (...articles: TestArticle[]) => new Map(articles.map((a) => [a.id, a]));

describe("answer grounding", () => {
  it("removes invented source markers, links, and image URLs", () => {
    const result = groundAgentAnswer(
      "Supported [1960-01-07-0]. Fake [1999-09-09-9]. " +
        "![fake](https://evil.example/image.webp) " +
        "[click](https://evil.example) https://evil.example/bare",
      lookupOf(article())
    );

    expect(result.citations.map((citation) => citation.articleId)).toEqual(["1960-01-07-0"]);
    expect(result.answer).toContain("[1960-01-07-0]");
    expect(result.answer).not.toContain("1999-09-09-9");
    expect(result.answer).not.toContain("evil.example");
    expect(result.answer).toContain("click");
  });

  it("allows only a registered image belonging to a cited source", () => {
    const result = groundAgentAnswer(
      "Evidence [1960-01-07-0]. ![invented description](https://archive.example/Page%201.webp)",
      lookupOf(article())
    );

    expect(result.answer).toContain(
      "![Verified printed caption](https://archive.example/Page%201.webp)"
    );
  });

  it("rejects a registered image when its article was not cited", () => {
    const result = groundAgentAnswer(
      "No citation. ![caption](https://archive.example/Page%201.webp)",
      lookupOf(article())
    );

    expect(result.citations).toEqual([]);
    expect(result.answer).not.toContain("archive.example");
  });

  it("grounds agent citations and images against tool-returned metadata", () => {
    const lookup = new Map([
      [
        "1965-03-15-4",
        {
          headline: "Tool result",
          editionDate: "1965-03-15",
          imageUrls: ["https://archive.example/tool.webp"],
          imageCaptions: ["Tool caption"],
        },
      ],
    ]);
    const result = groundAgentAnswer(
      "Claim [1965-03-15-4]. Fake [2000-01-01-1]. " +
        "![wrong alt](https://archive.example/tool.webp)",
      lookup
    );

    expect(result.citations).toEqual([
      {
        articleId: "1965-03-15-4",
        headline: "Tool result",
        editionDate: "1965-03-15",
      },
    ]);
    expect(result.answer).not.toContain("2000-01-01-1");
    expect(result.answer).toContain("![Tool caption](https://archive.example/tool.webp)");
  });

  it("drops a grouped marker whose articles are all invented", () => {
    const result = groundAgentAnswer("Claim [1999-08-08-8, 1999-09-09-9].", lookupOf(article()));
    expect(result.citations).toEqual([]);
    expect(result.answer).not.toContain("[");
  });

  it("counts every article in a grouped agent marker", () => {
    const meta = { headline: "H", editionDate: "1965-03-15", imageUrls: [], imageCaptions: [] };
    const lookup = new Map([
      ["1965-03-15-4", meta],
      ["1966-01-12-0", { ...meta, editionDate: "1966-01-12" }],
    ]);
    const result = groundAgentAnswer("Claim [1965-03-15-4, 2000-01-01-1, 1966-01-12-0].", lookup);

    expect(result.citations.map((citation) => citation.articleId)).toEqual([
      "1965-03-15-4",
      "1966-01-12-0",
    ]);
    expect(result.answer).toContain("[1965-03-15-4, 1966-01-12-0]");
    expect(result.answer).not.toContain("2000-01-01-1");
  });

  it("enforces the three-image output cap", () => {
    const source = article({
      imageUrls: ["https://a/1", "https://a/2", "https://a/3", "https://a/4"],
      imageCaptions: ["One", "Two", "Three", "Four"],
    });
    const result = groundAgentAnswer(
      "[1960-01-07-0] ![x](https://a/1) ![x](https://a/2) " +
        "![x](https://a/3) ![x](https://a/4)",
      lookupOf(source)
    );

    expect(result.answer.match(/!\[/g)).toHaveLength(3);
    expect(result.answer).not.toContain("https://a/4");
  });
});
