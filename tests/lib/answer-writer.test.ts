import { describe, expect, it, vi } from "vitest";

vi.mock("@/src/lib/claude-client", () => ({}));

import type Anthropic from "@anthropic-ai/sdk";
import {
  answerConfidence,
  answerTextFromContent,
  archiveRecordLines,
  articleTitle,
  buildWriterBrief,
  buildWriterRequest,
  groundWrittenAnswer,
  noEvidenceAnswer,
  splitIntoBlocks,
} from "@/src/lib/answer-writer";
import type { EvidenceArticle, EvidenceSet } from "@/src/lib/evidence";

function article(id: string, period = 0, overrides: Partial<EvidenceArticle> = {}): EvidenceArticle {
  return {
    id,
    editionDate: id.slice(0, 10),
    category: "News",
    headline: `Headline ${id}`,
    summary: "Summary",
    byline: null,
    bodyPlain: "Body text.",
    distance: null,
    source: "both",
    imageUrls: [],
    imageCaptions: [],
    relevanceScore: 0.8,
    period,
    ...overrides,
  };
}

function evidence(overrides: Partial<EvidenceSet> = {}): EvidenceSet {
  return {
    kind: "search",
    periods: [{ startDate: "1950-01-01", endDate: "2006-12-31", label: "all" }],
    holdings: [],
    articles: [article("1955-03-01-1"), article("1960-02-02-2"), article("1970-01-01-3")],
    nearest: [],
    method: "hybrid",
    candidatesSearched: 40,
    rankingDegraded: false,
    retrievalTimeMs: 0,
    rerankTimeMs: 0,
    ...overrides,
  };
}

const cite = (...ids: string[]) =>
  ids.map((articleId) => ({ articleId, headline: "H", editionDate: articleId.slice(0, 10) }));

describe("splitIntoBlocks", () => {
  it("keeps sentences whole and blocks near the target size", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} ends here.`).join(" ");
    const blocks = splitIntoBlocks(text);

    expect(blocks.length).toBeGreaterThan(1);
    expect(blocks.join(" ")).toBe(text);
    for (const block of blocks) expect(block).toMatch(/\.$/);
  });
});

describe("citation markers", () => {
  it("puts each cited passage's article ids after it, in the order of the search results", () => {
    const articles = [article("1955-03-01-1"), article("1960-02-02-2")];
    const content = [
      {
        type: "text",
        text: "Tuition rose.",
        citations: [
          { type: "search_result_location", search_result_index: 1, source: "1960-02-02-2" },
          { type: "search_result_location", search_result_index: 0, source: "1955-03-01-1" },
          { type: "search_result_location", search_result_index: 1, source: "1960-02-02-2" },
        ],
      },
      { type: "text", text: " Then fell.", citations: null },
    ] as unknown as Anthropic.ContentBlock[];

    const text = answerTextFromContent(content, articles);
    expect(text).toBe("Tuition rose. [1960-02-02-2, 1955-03-01-1] Then fell.");
    expect(groundWrittenAnswer(text, articles).citations.map((c) => c.articleId)).toEqual([
      "1960-02-02-2",
      "1955-03-01-1",
    ]);
  });

  it("sends every article as a citable search result ahead of the brief", () => {
    const request = buildWriterRequest({
      question: "Q?",
      questionType: "lookup",
      visual: false,
      evidence: evidence(),
    });
    const content = request.messages[0].content as Array<{ type: string; source?: string }>;

    expect(content.map((b) => b.source ?? b.type)).toEqual([
      "1955-03-01-1",
      "1960-02-02-2",
      "1970-01-01-3",
      "text",
    ]);
    expect(request).not.toHaveProperty("output_config.format");
  });
});

const words = (word: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${word} sentence ${i}.`).join(" ");

describe("what the writer reads", () => {
  const letter = article("1967-01-11-4", 0, {
    headline: "On the draft",
    bodyPlain: "I write to answer the dean. Dec. 31 John Heinzerling",
    facts: {
      pieceType: "letter",
      pieceTypeSource: "rule",
      pieceTypeConfidence: null,
      pieceTypeEvidence: "Editor, the Transcript:",
      salutation: "Editor, the Transcript:",
      dates: [{ text: "Dec. 31", date: "1966-12-31", role: "signed" }],
      quotes: [{ text: "why should we fight", speaker: "Dean Smith", stance: "rebuts" }],
      figures: [],
    },
  });

  it("titles an article with its kind, issue date, signed date and rebutted quotation", () => {
    expect(articleTitle(letter)).toBe(
      '[Letter to the editor] On the draft; issue of Wednesday, January 11, 1967; signed Dec. 31 (December 31, 1966); quotes Dean Smith (to rebut); rebuts "why should we fight" (Dean Smith)'
    );
  });

  it("notes a month and day in the text that falls in the year before the issue", () => {
    const news = article("1967-01-11-5", 0, { headline: "Vigil", bodyPlain: "On Dec. 28 students held a vigil." });
    expect(articleTitle(news)).toBe(
      'Vigil; issue of Wednesday, January 11, 1967; its "Dec. 28" is December 28, 1966'
    );
  });

  it("notes in the text, not the title, the day a weekday or last week most likely means", () => {
    const news = article("1985-02-01-0", 0, {
      headline: "Steeples resigns",
      bodyPlain: "Provost Steeples resigned Wednesday. Last week the faculty met.",
    });
    expect(articleTitle(news)).toBe("Steeples resigns; issue of Friday, February 1, 1985");
    const request = buildWriterRequest({
      question: "When did Steeples resign?",
      questionType: "lookup",
      visual: false,
      evidence: evidence({ articles: [news] }),
    });
    const [result] = request.messages[0].content as Array<{ content: Array<{ text: string }> }>;
    expect(result.content.map((b) => b.text).join(" ")).toContain(
      "Provost Steeples resigned Wednesday [Jan. 30, 1985]. Last week [Jan. 21–25, 1985] the faculty met."
    );
  });

  it("keeps the words around a date the title names, however long the article", () => {
    const long = article("1970-01-07-10", 0, {
      headline: "ROTC",
      bodyPlain: `${words("Opening", 80)} The faculty voted on the issue Dec. 1. ${words("Later", 300)}`,
      matchedPassages: [words("Matched", 200)],
    });
    const request = buildWriterRequest({
      question: "When did the faculty vote?",
      questionType: "lookup",
      visual: false,
      evidence: evidence({ articles: [long] }),
    });
    const [result] = request.messages[0].content as Array<{ content: Array<{ text: string }> }>;
    expect(result.content.map((b) => b.text).join(" ")).toContain(
      "voted on the issue Dec. 1 [1969]."
    );
  });

  it("keeps a matched passage that starts with the opening and runs past it", () => {
    const body = `${words("Opening", 80)} The colloquium is a hallmark program. ${words("Later", 200)}`;
    const long = article("1989-04-26-2", 0, {
      headline: "Warren reflects",
      bodyPlain: body,
      matchedPassages: [body.slice(0, 3100), body.slice(3100)],
    });
    const request = buildWriterRequest({
      question: "What did Warren say about the colloquium?",
      questionType: "lookup",
      visual: false,
      evidence: evidence({ articles: [long] }),
    });
    const [result] = request.messages[0].content as Array<{ content: Array<{ text: string }> }>;
    expect(result.content.map((b) => b.text).join(" ")).toContain("hallmark program");
  });

  it("puts a salutation the body lacks in its own citable block", () => {
    const request = buildWriterRequest({
      question: "Q?",
      questionType: "lookup",
      visual: false,
      evidence: evidence({ articles: [letter] }),
    });
    const [result] = request.messages[0].content as Array<{ content: Array<{ text: string }> }>;
    expect(result.content.map((b) => b.text).slice(0, 2)).toEqual([
      "Headline: On the draft, Issue of Wednesday, January 11, 1967, section: News.",
      "Editor, the Transcript:",
    ]);
  });

  it("sends thin holdings and keyword counts as a citable Archive records result, not in the brief", () => {
    const params = {
      question: "Q?",
      questionType: "broad" as const,
      visual: false,
      evidence: evidence({
        periods: [
          { startDate: "1950-01-01", endDate: "1959-12-31", label: "1950s" },
          { startDate: "1962-01-01", endDate: "1962-12-31", label: "1962" },
        ],
        holdings: [
          { startDate: "1950-01-01", endDate: "1959-12-31", editionCount: 30, articleCount: 412 },
          { startDate: "1962-01-01", endDate: "1962-12-31", editionCount: 2, articleCount: 90, editionDates: ["1962-03-07", "1962-10-31"] },
        ],
        mentionsByYear: {
          query: "draft",
          counts: [
            { year: "1955", editions: 3, articles: 40, matchingArticles: 2 },
            { year: "1962", editions: 2, articles: 90, matchingArticles: 5 },
          ],
        },
      }),
    };
    const content = buildWriterRequest(params).messages[0].content as Array<{
      type: string;
      source?: string;
      content?: Array<{ text: string }>;
    }>;
    const records = content.find((b) => b.source === "archive-records");

    expect(content.map((b) => b.source ?? b.type).slice(-2)).toEqual(["archive-records", "text"]);
    // A well-stocked period's issue count would only tempt a caveat.
    expect(records?.content?.map((b) => b.text)).toEqual([
      "1962: the archive holds 2 issues (90 articles): March 7, 1962; October 31, 1962.",
      expect.stringContaining('Articles that use the words "draft"'),
      "1955: 2 articles in 3 surviving issues (0.7 per issue).",
      "1962: 5 articles in 2 surviving issues (2.5 per issue).",
      "In all: 7 articles in 5 surviving issues.",
      "The year with the most: 1962, 5 articles in 2 issues; next 1955 (2).",
    ]);
    expect(buildWriterBrief(params)).not.toContain("the archive holds");
  });

  it("counts a long span by decade, with the peak and the highest rate worked out, and when it ran", () => {
    const counts = Array.from({ length: 20 }, (_, i) => ({
      year: String(1950 + i),
      editions: i < 10 ? 2 : 4,
      articles: 50,
      matchingArticles: i === 0 ? 6 : i === 15 ? 9 : 1,
    }));
    const records = archiveRecordLines({
      evidence: evidence({
        mentionsByYear: { query: "homecoming", counts },
        topicTimeline: {
          query: "homecoming",
          decades: [
            { decade: "1950s", articles: 15, withPhotos: 2, firstDate: "1950-10-04", lastDate: "1959-10-21", firstPhotoDate: "1951-10-10", lastPhotoDate: "1958-10-15" },
            { decade: "1960s", articles: 18, withPhotos: 0, firstDate: "1960-10-12", lastDate: "1969-11-05", firstPhotoDate: null, lastPhotoDate: null },
          ],
        },
      }),
    });
    expect(records).toEqual([
      expect.stringContaining('Articles that use the words "homecoming"'),
      "1950s: 15 articles in 20 surviving issues (0.8 per issue); most in 1950 (6).",
      "1960s: 18 articles in 40 surviving issues (0.5 per issue); most in 1965 (9).",
      "In all: 33 articles in 60 surviving issues.",
      "Decades by number of articles: the 1960s (18), the 1950s (15).",
      "The year with the most: 1965, 9 articles in 4 issues; next 1950 (6) and 1951 (1).",
      "The most per surviving issue: the 1950s, at 0.8 per issue.",
      "Those articles ran from October 4, 1950 to November 5, 1969; 2 with photographs, from October 10, 1951 to October 15, 1958.",
    ]);
  });

  it("gives a question that isn't a count only when the topic ran, never counts by decade", () => {
    const records = archiveRecordLines({
      evidence: evidence({
        topicTimeline: {
          query: "tuition",
          decades: [
            { decade: "1950s", articles: 1, withPhotos: 0, firstDate: "1955-03-02", lastDate: "1955-03-02", firstPhotoDate: null, lastPhotoDate: null },
            { decade: "2000s", articles: 10, withPhotos: 1, firstDate: "2000-01-26", lastDate: "2006-04-20", firstPhotoDate: "2002-10-30", lastPhotoDate: "2002-10-30" },
          ],
        },
      }),
    });
    expect(records.filter((line) => line.includes("tuition"))).toEqual([
      'Articles that use the words "tuition" ran from March 2, 1955 to April 20, 2006; 1 with photographs, from October 30, 2002 to October 30, 2002.',
    ]);
  });

  it("tells a class year as the class's years on campus", () => {
    const front = evidence({ kind: "front-pages" });
    const brief = buildWriterBrief({
      question: "class of 1989",
      questionType: "overview",
      visual: true,
      evidence: front,
      classYear: 1989,
    });
    expect(brief).toContain("the class of 1989's years at Ohio Wesleyan, fall 1985 to spring 1989");
    expect(brief).toContain("A photograph from those years fits the question.");
    expect(brief).not.toContain("THE ISSUES");
    expect(
      buildWriterBrief({ question: "1989", questionType: "overview", visual: false, evidence: front })
    ).toContain("THE ISSUES");
  });

  it("caps a broad answer's length", () => {
    expect(
      buildWriterBrief({ question: "Q?", questionType: "broad", visual: false, evidence: evidence() })
    ).toContain("LENGTH: No more than 350 words");
  });

  it("marks a passage that cites the Archive records", () => {
    const content = [
      {
        type: "text",
        text: "The archive holds 30 issues from the 1950s.",
        citations: [
          { type: "search_result_location", search_result_index: 3, source: "archive-records" },
        ],
      },
    ] as unknown as Anthropic.ContentBlock[];
    expect(answerTextFromContent(content, evidence().articles)).toBe(
      "The archive holds 30 issues from the 1950s. [archive]"
    );
  });
});

describe("answerConfidence", () => {
  it("is low when nothing scored the evidence, the answer was cut off, or nothing was cited", () => {
    expect(answerConfidence({ citations: cite("1955-03-01-1"), evidence: evidence({ rankingDegraded: true }), truncated: false })).toBe("low");
    expect(answerConfidence({ citations: cite("1955-03-01-1"), evidence: evidence(), truncated: true })).toBe("low");
    expect(answerConfidence({ citations: [], evidence: evidence(), truncated: false })).toBe("low");
  });

  it("is high with three citations, but medium when a multi-period answer cites one period", () => {
    const three = cite("1955-03-01-1", "1960-02-02-2", "1970-01-01-3");
    expect(answerConfidence({ citations: three, evidence: evidence(), truncated: false })).toBe("high");

    const twoPeriods = evidence({
      periods: [
        { startDate: "1950-01-01", endDate: "1959-12-31", label: "1950s" },
        { startDate: "1960-01-01", endDate: "1979-12-31", label: "1960–1979" },
      ],
      articles: [article("1955-03-01-1", 0), article("1956-02-02-2", 0), article("1957-01-01-3", 0), article("1970-01-01-4", 1)],
    });
    expect(
      answerConfidence({ citations: cite("1955-03-01-1", "1956-02-02-2", "1957-01-01-3"), evidence: twoPeriods, truncated: false })
    ).toBe("medium");
  });
});

describe("noEvidenceAnswer", () => {
  it("names periods with no issues and lists the few issues a sparse period has", () => {
    const answer = noEvidenceAnswer(
      evidence({
        periods: [
          { startDate: "1940-01-01", endDate: "1949-12-31", label: "1940s" },
          { startDate: "1985-01-01", endDate: "1985-12-31", label: "1985" },
        ],
        holdings: [
          { startDate: "1940-01-01", endDate: "1949-12-31", editionCount: 0, articleCount: 0 },
          { startDate: "1985-01-01", endDate: "1985-12-31", editionCount: 2, articleCount: 60, editionDates: ["1985-02-01", "1985-02-08"] },
        ],
      })
    );

    expect(answer).toContain("no issues from 1940s");
    expect(answer).toContain("only 2 issues: February 1, 1985; February 8, 1985");
  });

  it("says how much was searched and points at the nearest articles", () => {
    const answer = noEvidenceAnswer(
      evidence({
        holdings: [{ startDate: "1950-01-01", endDate: "2006-12-31", editionCount: 366, articleCount: 12000 }],
        nearest: [article("1999-01-01-5")],
      })
    );

    expect(answer).toContain("The archive holds 366 issues from 1950 to 2006.");
    expect(answer).toContain("The nearest articles follow, though none answers the question.");
    expect(answer).not.toMatch(/\bI\b|Sources/);
  });
});
