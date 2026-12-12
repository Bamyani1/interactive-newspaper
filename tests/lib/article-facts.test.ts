import { describe, expect, it } from "vitest";

import {
  textDates,
  trustedPieceType,
  validateExtraction,
  type ArticleFacts,
} from "@/src/lib/article-facts";
import { letterSalutation, rulePieceType } from "@/src/server/ocr-adapter";
import type { OcrArticle } from "@/src/types";

describe("textDates", () => {
  it("gives a month and day the year nearest the issue date", () => {
    expect(textDates("Signed Dec. 31. The vote is Feb. 3.", "1967-01-11")).toEqual([
      { text: "Dec. 31", date: "1966-12-31", yearInferred: true },
      { text: "Feb. 3", date: "1967-02-03", yearInferred: true },
    ]);
  });

  it("keeps a printed year", () => {
    expect(textDates("On June 4, 1970 the board met.", "1971-01-11")).toEqual([
      { text: "June 4, 1970", date: "1970-06-04", yearInferred: false },
    ]);
  });
});

describe("validateExtraction", () => {
  const article = {
    headline: "Draft letter",
    byline: "John Heinzerling",
    salutation: "Editor, the Transcript:",
    body: 'The dean asked "why should we fight" in chapel. Tuition is $1,600. Dec. 31',
  };

  it("keeps only what the text bears out", () => {
    const facts = validateExtraction(
      {
        piece_type: "letter",
        piece_type_confidence: 1.4,
        piece_type_evidence: "Editor, the Transcript:",
        dates: [
          { text: "Dec. 31", date: "1966-12-31", role: "signed" },
          { text: "Jan. 5", date: "1967-01-05", role: "event" },
          { text: "Dec. 31", date: "late 1966", role: "signed" },
        ],
        quotes: [
          { text: "“why should we fight”", speaker: "the dean", stance: "rebuts" },
          { text: "we will not go", speaker: "students", stance: "reports" },
        ],
        figures: [
          { value: "$1,600", about: "tuition", sentence: "Tuition is $1,600." },
          { value: "$2,000", about: "fees", sentence: "" },
        ],
      },
      article
    );

    expect(facts.pieceType).toBe("letter");
    expect(facts.pieceTypeConfidence).toBe(1);
    expect(facts.pieceTypeEvidence).toBe("Editor, the Transcript:");
    expect(facts.dates).toEqual([{ text: "Dec. 31", date: "1966-12-31", role: "signed" }]);
    expect(facts.quotes).toEqual([
      { text: "why should we fight", speaker: "the dean", stance: "rebuts" },
    ]);
    expect(facts.figures.map((f) => f.value)).toEqual(["$1,600"]);
  });

  it("keeps a date no more precise than its printed words", () => {
    const facts = validateExtraction(
      {
        dates: [
          { text: "1776", date: "1776-01-01", role: "reference" },
          { text: "Nov. 1948", date: "1948-11-01", role: "reference" },
          { text: "Dec. 31", date: "1966-12-31", role: "signed" },
        ],
      },
      { ...article, body: `${article.body} Since 1776. In Nov. 1948 it began.` }
    );
    expect(facts.dates.map((d) => d.date)).toEqual(["1776", "1948-11", "1966-12-31"]);
  });

  it("drops evidence that isn't the article's own words, and an unknown type", () => {
    const facts = validateExtraction(
      { piece_type: "op-ed", piece_type_evidence: "Opinion page" },
      article
    );
    expect(facts.pieceType).toBeNull();
    expect(facts.pieceTypeEvidence).toBe("");
  });
});

describe("trustedPieceType", () => {
  const base: ArticleFacts = {
    pieceType: "editorial",
    pieceTypeSource: "model",
    pieceTypeConfidence: 0.7,
    pieceTypeEvidence: null,
    salutation: null,
    dates: [],
    quotes: [],
    figures: [],
  };

  it("trusts a rule always, and a model only when it is sure", () => {
    expect(trustedPieceType(base)).toBeNull();
    expect(trustedPieceType({ ...base, pieceTypeConfidence: 0.9 })).toBe("editorial");
    expect(trustedPieceType({ ...base, pieceTypeSource: "rule", pieceTypeConfidence: null })).toBe(
      "editorial"
    );
    expect(trustedPieceType(undefined)).toBeNull();
  });
});

describe("piece type rules", () => {
  it("finds a letter's salutation alone on the first line", () => {
    expect(letterSalutation("Editor, the Transcript:\nI write to")).toBe("Editor, the Transcript:");
    expect(letterSalutation("To The Editor:\nI write")).toBe("To The Editor:");
    expect(letterSalutation("Dear Editor,\nI write")).toBe("Dear Editor,");
    expect(letterSalutation("Dear Sir:\nI write")).toBe("Dear Sir:");
    expect(letterSalutation("Dear Sir: I want to congratulate you.")).toBe("Dear Sir:");
    expect(letterSalutation("The editor of the yearbook resigned on Monday.")).toBeNull();
  });

  it("labels letters, columns and editorials, and leaves the rest to the model", () => {
    const ocr = (overrides: Partial<OcrArticle>) => ({ body: "Text.", ...overrides }) as OcrArticle;
    expect(rulePieceType(ocr({ body: "To the Editor:\nText." }))?.pieceType).toBe("letter");
    expect(rulePieceType(ocr({ writer_position: "Transcript columnist" }))).toEqual({
      pieceType: "column",
      evidence: "Transcript columnist",
    });
    expect(rulePieceType(ocr({ author: "The Editorial Board" }))?.pieceType).toBe("editorial");
    expect(rulePieceType(ocr({ author: "Jane Doe", writer_position: "null" }))).toBeNull();
  });
});
