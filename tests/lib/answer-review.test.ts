import { beforeEach, describe, expect, it, vi } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/src/lib/claude-client", () => ({
  getClaudeClient: () => ({ messages: { create } }),
  jsonOutputFormat: (schema: unknown) => ({ type: "json_schema", schema }),
  messageText: (response: { content: Array<{ text: string }> }) => response.content[0].text,
}));
vi.mock("@/src/lib/cost-tracker", () => ({
  executeTrackedGenerationCall: (options: { call: () => Promise<unknown> }) => options.call(),
}));

import {
  answerSentences,
  checkSentence,
  rankSources,
  rawAnswerText,
  reviewAnswer,
  uncitedFactSentences,
  type AnswerPiece,
  type ReviewSource,
} from "@/src/lib/answer-review";
import type { ArticleFacts } from "@/src/lib/article-facts";
import type { EvidenceArticle } from "@/src/lib/evidence";

function piece(text: string, ids: string[] = [], archive = false): AnswerPiece {
  return { text, ids, archive, refs: [] };
}

function facts(overrides: Partial<ArticleFacts> = {}): ArticleFacts {
  return {
    pieceType: null,
    pieceTypeSource: null,
    pieceTypeConfidence: null,
    pieceTypeEvidence: null,
    salutation: null,
    dates: [],
    quotes: [],
    figures: [],
    ...overrides,
  };
}

function source(id: string, blocks: string[], articleFacts?: ArticleFacts): ReviewSource {
  const article = {
    id,
    editionDate: id.slice(0, 10),
    headline: `Headline ${id}`,
    bodyPlain: blocks.join(" "),
    facts: articleFacts,
  } as EvidenceArticle;
  return { id, title: `Headline ${id}; issue of ${id.slice(0, 10)}`, blocks, article };
}

// Graders found uncited asides ("in 2000 the trustees' budgets…") in 3 of
// the 5 answers that failed Supported; the check now re-cites or marks them.
describe("uncitedFactSentences", () => {
  it("finds uncited sentences that name a date or a name, not framing", () => {
    expect(
      uncitedFactSentences([
        piece("Tuition rose.", ["1960-02-02-2"]),
        piece(" In 2000 the trustees tied pay to tuition. Costs kept climbing."),
      ]).map((s) => s.text)
    ).toEqual(["In 2000 the trustees tied pay to tuition."]);
  });

  it("counts a sentence cited when any block of it is, and skips headings and images", () => {
    expect(
      uncitedFactSentences([
        piece("In Feb. 1968, "),
        piece("students marched", ["1968-02-07-3"]),
        piece(". Then in 1970 Gov. Rhodes spoke.\n\n## 1970s\n\n"),
        piece("![Marchers](https://img.example/1.jpg)\n\nMore followed."),
      ]).map((s) => s.text)
    ).toEqual(["Then in 1970 Gov. Rhodes spoke."]);
  });

  it("treats a sentence citing the Archive records as cited", () => {
    expect(
      uncitedFactSentences([piece("The archive holds 30 issues from the 1950s.", [], true)])
    ).toEqual([]);
  });
});

describe("answerSentences", () => {
  it("shows a source once per sentence, not after each of its blocks", () => {
    expect(
      rawAnswerText([
        piece("In 1964 the board met,", ["1964-02-19-7"]),
        piece(" and it voted.", ["1964-02-19-7", "1964-02-19-14"]),
        piece(" It adjourned.", ["1964-02-19-7"]),
      ])
    ).toBe(
      "In 1964 the board met, and it voted. [1964-02-19-7, 1964-02-19-14] It adjourned. [1964-02-19-7]"
    );
  });

  it("waits for a later block of the same sentence that cites the same article", () => {
    expect(
      rawAnswerText([
        piece('He called it "the only right faith,"', ["1988-12-07-2"]),
        piece(" and he described"),
        piece(" discrimination on campus.", ["1988-12-07-2"]),
        piece(" It was Dec. 1", ["1969-12-03-1"]),
        piece(" (1969). Anderson wrote", []),
        piece(" a letter.", ["1969-12-03-1"]),
      ])
    ).toBe(
      'He called it "the only right faith," and he described discrimination on campus. [1988-12-07-2] It was Dec. 1 [1969-12-03-1] (1969). Anderson wrote a letter. [1969-12-03-1]'
    );
  });

  it("shows the Archive records' marker once a sentence, like an article's chip", () => {
    expect(
      rawAnswerText([
        piece("Parking peaked in 1986.", [], true),
        piece(" The 1980s led per issue.", [], true),
        piece(" A columnist paid $15.", ["1986-10-17-27"]),
        piece("\n\n- 1990s: 14 articles.", [], true),
        piece("\n- 2000s: 22 articles.", [], true),
        piece("\n\nIt peaked in 1986.", [], true),
      ])
    ).toBe(
      "Parking peaked in 1986. [archive] The 1980s led per issue. [archive] A columnist paid $15. [1986-10-17-27]\n\n- 1990s: 14 articles. [archive]\n- 2000s: 22 articles. [archive]\n\nIt peaked in 1986. [archive]"
    );
  });

  it("puts a block's chip after each sentence it covers, not just its last", () => {
    expect(
      rawAnswerText([
        piece("Then it fell", ["1960-02-02-2"]),
        piece(". Jim Wuwert '97 answered it in a letter. He wrote to Gen. Smith.", ["1996-01-24-9"]),
      ])
    ).toBe(
      "Then it fell [1960-02-02-2]. Jim Wuwert '97 answered it in a letter. [1996-01-24-9] He wrote to Gen. Smith. [1996-01-24-9]"
    );
  });

  it("shows the marker once for a sentence cited in two blocks", () => {
    expect(
      rawAnswerText([
        piece("The 1980s had 77 articles,", [], true),
        piece(" the most of any decade.", [], true),
      ])
    ).toBe("The 1980s had 77 articles, [archive] the most of any decade.");
  });

  it("keeps the offsets of the text without markers", () => {
    const pieces = [piece("Tuition rose.", ["1960-02-02-2"]), piece(" Then it fell.")];
    const [first, second] = answerSentences(pieces);
    const plain = pieces.map((p) => p.text).join("");

    expect(plain.slice(first.start, first.contentEnd)).toBe("Tuition rose.");
    expect(first.ids).toEqual(["1960-02-02-2"]);
    expect(plain.slice(second.start, second.contentEnd)).toBe("Then it fell.");
    expect(rawAnswerText(pieces)).toBe("Tuition rose. [1960-02-02-2] Then it fell.");
  });
});

describe("checkSentence", () => {
  const letter = source(
    "1967-01-11-4",
    [
      "Headline: Vietnam, Issue of January 11, 1967.",
      "Editor, the Transcript:",
      "We ask why 300 students signed.",
      'The dean asked "why should we fight" and we answer him. Dec. 31 John Heinzerling',
    ],
    facts({
      pieceType: "letter",
      pieceTypeSource: "rule",
      dates: [{ text: "Dec. 31", date: "1966-12-31", role: "signed" }],
      quotes: [{ text: "why should we fight", speaker: "Dean Smith", stance: "rebuts" }],
    })
  );
  const sentence = (text: string, archive = false) =>
    answerSentences([piece(text, [letter.id], archive)])[0];

  it("passes a sentence its article bears out", () => {
    expect(checkSentence(sentence("A 1966 letter said 300 students signed."), [letter])).toEqual(
      []
    );
  });

  it("flags a figure or a year the cited article doesn't contain", () => {
    const flags = checkSentence(sentence("In 1971, 450 students signed."), [letter]);
    expect(flags.map((f) => [f.kind, f.detail])).toEqual([
      ["figure_not_in_cited_article", "450"],
      ["year_not_in_cited_article", "1971"],
    ]);
  });

  it("flags an event dated by the issue's month when the passage dates it relatively", () => {
    const board = source("1975-03-06-2", [
      "Headline: Le Bijou, Issue of March 6, 1975.",
      "The Publications Board voted last week to end the yearbook.",
    ]);
    const cited = (text: string) =>
      answerSentences([
        {
          text,
          ids: [board.id],
          archive: false,
          refs: [{ result: 0, startBlock: 1, endBlock: 2, citedText: "" }],
        },
      ])[0];
    expect(
      checkSentence(cited("In March 1975, the Publications Board voted to end it."), [board]).map(
        (f) => f.kind
      )
    ).toEqual(["relative_date_as_event_date"]);
    expect(
      checkSentence(cited("The week before the March 6, 1975 issue, the board voted."), [board])
    ).toEqual([]);
  });

  it("flags the issue year used for a letter signed the year before", () => {
    const flags = checkSentence(sentence("A 1967 letter said 300 students signed."), [letter]);
    expect(flags.map((f) => f.kind)).toEqual(["issue_date_as_event_date"]);
  });

  it("flags a piece called by another kind than its facts give", () => {
    const flags = checkSentence(sentence("A 1966 editorial said 300 students signed."), [letter]);
    expect(flags.map((f) => f.kind)).toEqual(["piece_type_mismatch"]);
  });

  it("flags a quotation the author repeats to rebut", () => {
    const flags = checkSentence(sentence('The writer asked "why should we fight" in 1966.'), [
      letter,
    ]);
    expect(flags.map((f) => f.kind)).toEqual(["rebutted_quote", "quote_speaker_missing"]);
  });

  it("flags an uncited claim about what the archive holds", () => {
    const [uncited] = answerSentences([piece("The archive holds only 30 issues from the 1950s.")]);
    expect(checkSentence(uncited, [letter]).map((f) => f.kind)).toEqual(["archive_claim_uncited"]);
  });
});

describe("rankSources", () => {
  it("puts the article sharing the rarer words first and drops ones sharing fewer than two", () => {
    const tuition = source("1960-02-02-2", ["Trustees raised tuition to $1,600 in the spring."]);
    const football = source("1960-02-02-3", ["The football team lost to Denison."]);
    const ranked = rankSources("Trustees raised tuition to $1,600.", [football, tuition]);
    expect(ranked.map((s) => s.id)).toEqual(["1960-02-02-2"]);
  });
});

describe("reviewAnswer repairs in code", () => {
  const signal = new AbortController().signal;
  const rewrite = async (sentence: string, id: string, text: string[]) =>
    (
      await reviewAnswer({
        pieces: [piece(sentence, [id])],
        sources: [source(id, [`Headline, issue of ${id.slice(0, 10)}.`, ...text])],
        signal,
        requestId: "fix",
      })
    ).text;
  function withArticle(base: ReviewSource, fields: Partial<EvidenceArticle>): ReviewSource {
    return { ...base, article: { ...base.article!, ...fields } };
  }

  beforeEach(() => {
    create.mockReset();
    create.mockResolvedValue({
      content: [{ type: "text", text: JSON.stringify({ items: [] }) }],
      usage: { input_tokens: 10, output_tokens: 10 },
    });
  });

  // Graders' remaining date errors: the writer used the issue's month or
  // year though the cited text's note dated the event earlier.
  it("rewrites an opening issue month from the note the cited article gives", async () => {
    const vote = source("1975-03-06-2", [
      "Details.",
      "The Publications Board voted unanimously last week [Feb. 24–28, 1975] to drop the yearbook.",
    ]);
    const review = await reviewAnswer({
      pieces: [
        piece("In March 1975, the Publications Board voted unanimously to drop the yearbook.", [
          "1975-03-06-2",
        ]),
      ],
      sources: [vote],
      signal,
      requestId: "fix1",
    });
    expect(review.text).toBe(
      "In late February 1975, the Publications Board voted unanimously to drop the yearbook. [1975-03-06-2]"
    );
    expect(review.flags).toContainEqual({
      kind: "issue_month_corrected",
      sentence: "In March 1975, the Publications Board voted unanimously to drop the yearbook.",
      detail: "In late February 1975",
    });
  });

  it("rewrites an opening issue year to the term a note on the same name gives", async () => {
    expect(
      await rewrite(
        'In 1968, pickets carrying "Burn Draft Cards" signs met Gen. Curtis LeMay.',
        "1968-01-31-4",
        [
          "While here, LeMay was met by pickets.",
          "LeMay noted during his visit here last term [fall 1967] that professors cause unrest.",
          "On Nov. 16 [1967] in Washington students turned in their draft cards.",
        ]
      )
    ).toBe(
      'In fall 1967, pickets carrying "Burn Draft Cards" signs met Gen. Curtis LeMay. [1968-01-31-4]'
    );
  });

  it("leaves the issue date on the piece, a plan, a telling, or another matter", async () => {
    const id = "1975-03-06-2";
    const vote = "The Publications Board voted last week [Feb. 24–28, 1975] to drop the yearbook.";
    const cases: Array<[string, string[]]> = [
      ["In March 1975, the Transcript reported the board's vote.", [vote]],
      ["In March 1975, the Publications Board was to vote again.", [vote]],
      [
        "In March 1975, students faced fines for parking.",
        ["Dean Wolf told the Transcript last week [Feb. 24–28, 1975] that students parking illegally face fines."],
      ],
      [
        "In March 1975, the yearbook staff resigned in protest.",
        ["The Publications Board met last week [Feb. 24–28, 1975].", "The yearbook staff resigned in protest Monday."],
      ],
    ];
    for (const [sentence, text] of cases) {
      expect(await rewrite(sentence, id, text)).toBe(`${sentence} [${id}]`);
    }
  });

  it("cites a line about an embedded photograph to the article with that photo", async () => {
    const url = "https://img.example/1988-02-10/images/0001_Page 1_img1.webp";
    const rally = withArticle(source("1988-02-10-12", ["Details.", "Body."]), {
      imageUrls: [url],
      imageCaptions: ["Senior Jonathan Morris and Trustee William E. Smith talk about divestment."],
    });
    const embed = "![Morris and Smith](https://img.example/1988-02-10/images/0001_Page%201_img1.webp)";
    const review = await reviewAnswer({
      pieces: [
        piece(
          `The photograph shows senior Jonathan Morris and Trustee William E. Smith talking about divestment.\n${embed}`
        ),
      ],
      sources: [rally],
      signal,
      requestId: "fix4",
    });
    expect(review.text).toBe(
      `The photograph shows senior Jonathan Morris and Trustee William E. Smith talking about divestment. [1988-02-10-12]\n${embed}`
    );
    expect(review.cited).toBe(1);
  });

  it("cites a line naming one article's writer before what they wrote", async () => {
    const letter = withArticle(source("1989-02-01-12", ["Details.", "Body."]), {
      byline: "Meridith Weiss '92",
    });
    const column = withArticle(source("1988-11-30-3", ["Details.", "Body."]), {
      byline: "Thomas Andary",
    });
    const review = await reviewAnswer({
      pieces: [
        piece("Andary's column called it a crisis.", ["1988-11-30-3"]),
        piece(" Meridith Weiss '92 answered him in a letter to the editor."),
        piece(" A letter answered Weiss."),
      ],
      sources: [column, letter],
      signal,
      requestId: "fix5",
    });
    expect(review.text).toBe(
      "Andary's column called it a crisis. [1988-11-30-3] Meridith Weiss '92 answered him in a letter to the editor. [1989-02-01-12] A letter answered Weiss."
    );
  });

  it("picks between two pieces by one writer by the date the line gives", async () => {
    const byline = "Jim Wuwert '97";
    const october = withArticle(source("1995-10-25-19", ["Details.", "Body."]), { byline });
    const january = withArticle(source("1996-01-24-9", ["Details.", "Body."]), { byline });
    const review = await reviewAnswer({
      pieces: [piece("Jim Wuwert '97 answered in a letter published January 24, 1996.")],
      sources: [october, january],
      signal,
      requestId: "fix6",
    });
    expect(review.text).toBe(
      "Jim Wuwert '97 answered in a letter published January 24, 1996. [1996-01-24-9]"
    );
  });
});

describe("reviewAnswer", () => {
  const tuition = source("1960-02-02-2", [
    "Headline: Tuition, Issue of February 2, 1960.",
    "Trustees raised tuition to $1,600 in the spring.",
  ]);
  const signal = new AbortController().signal;
  const reply = (items: unknown[]) => ({
    content: [{ type: "text", text: JSON.stringify({ items }) }],
    usage: { input_tokens: 10, output_tokens: 10 },
  });

  beforeEach(() => {
    create.mockReset();
  });

  it("cites an uncited sentence its article states, with the words to show for it", async () => {
    create.mockResolvedValue(
      reply([
        {
          id: "s0",
          verdict: "supported",
          support: ["A"],
          evidence: "Trustees raised tuition to $1,600",
          correction: "",
        },
      ])
    );
    const review = await reviewAnswer({
      pieces: [piece("Trustees raised tuition to $1,600 in 1960.")],
      sources: [tuition],
      signal,
      requestId: "r1",
    });
    expect(review.text).toBe("Trustees raised tuition to $1,600 in 1960. [1960-02-02-2]");
    expect(review.cited).toBe(1);
  });

  it("offers the Archive records for a line about which decade had the most", async () => {
    const records: ReviewSource = {
      id: "archive-records",
      title: "Archive records",
      blocks: ["1950s: 67 articles in 30 issues.", "1980s: 38 articles in 177 issues."],
    };
    create.mockResolvedValue(
      reply([{ id: "s0", verdict: "supported", support: ["A"], evidence: "67 articles in 30 issues", correction: "" }])
    );
    const review = await reviewAnswer({
      pieces: [piece("The 1950s ran the most homecoming stories, 67 in 30 issues.")],
      sources: [tuition, records],
      signal,
      requestId: "r1b",
    });
    expect(create.mock.calls[0][0].messages[0].content).toContain("1980s: 38 articles");
    expect(review.text).toBe("The 1950s ran the most homecoming stories, 67 in 30 issues. [archive]");
  });

  // Graders found the check's wrong citations on summary lines: "The 1985
  // coverage centered on…" cited to one unrelated story.
  it("never offers an article for a line summing up coverage or a decade", async () => {
    const records: ReviewSource = {
      id: "archive-records",
      title: "Archive records",
      blocks: ["1950s: 67 articles in 30 issues."],
    };
    create.mockResolvedValue(reply([]));
    const summary = await reviewAnswer({
      pieces: [piece("The Transcript's 1985 coverage centered on Trustees and tuition.")],
      sources: [tuition],
      signal,
      requestId: "r-sum",
    });
    expect(create).not.toHaveBeenCalled();
    expect(summary.text).toBe("The Transcript's 1985 coverage centered on Trustees and tuition.");

    await reviewAnswer({
      pieces: [piece("By the 1960s Trustees kept raising tuition.")],
      sources: [tuition, records],
      signal,
      requestId: "r-sum2",
    });
    const prompt = create.mock.calls[0][0].messages[0].content as string;
    expect(prompt).toContain("1950s: 67 articles");
    expect(prompt).not.toContain("Trustees raised tuition");
  });

  it("leaves the sentence alone when the quoted evidence isn't in the passage", async () => {
    create.mockResolvedValue(
      reply([
        {
          id: "s0",
          verdict: "supported",
          support: ["A"],
          evidence: "tuition doubled overnight",
          correction: "",
        },
      ])
    );
    const review = await reviewAnswer({
      pieces: [piece("Trustees raised tuition to $1,600 in 1960.")],
      sources: [tuition],
      signal,
      requestId: "r2",
    });
    expect(review.text).toBe("Trustees raised tuition to $1,600 in 1960.");
    expect(review.cited).toBe(0);
  });

  it("won't cite on a name or a few words alone", async () => {
    create.mockResolvedValue(
      reply([{ id: "s0", verdict: "supported", support: ["A"], evidence: "Trustees raised tuition", correction: "" }])
    );
    const review = await reviewAnswer({
      pieces: [piece("Trustees raised tuition to $1,600 in 1960.")],
      sources: [tuition],
      signal,
      requestId: "r2b",
    });
    expect(review.cited).toBe(0);
  });

  it("cites only the passages that hold the quoted words", async () => {
    const other = source("1960-02-09-4", ["Trustees raised tuition again, students said."]);
    create.mockResolvedValue(
      reply([
        {
          id: "s0",
          verdict: "supported",
          support: ["A", "B"],
          evidence: "Trustees raised tuition to $1,600",
          correction: "",
        },
      ])
    );
    const review = await reviewAnswer({
      pieces: [piece("Trustees raised tuition to $1,600 in 1960.")],
      sources: [tuition, other],
      signal,
      requestId: "r2c",
    });
    expect(review.text).toBe("Trustees raised tuition to $1,600 in 1960. [1960-02-02-2]");
  });

  it("never asks an article to show what is absent", async () => {
    const review = await reviewAnswer({
      pieces: [piece("No article reports a Denison championship in 1962.")],
      sources: [tuition],
      signal,
      requestId: "r2d",
    });
    expect(create).not.toHaveBeenCalled();
    expect(review.text).toBe("No article reports a Denison championship in 1962.");
  });

  it("flags an uncited sentence nothing states, leaving it as written", async () => {
    create.mockResolvedValue(
      reply([{ id: "s0", verdict: "not_supported", support: [], evidence: "", correction: "" }])
    );
    const review = await reviewAnswer({
      pieces: [piece("Trustees raised tuition to $1,600 after a vote in Gray Chapel.")],
      sources: [tuition],
      signal,
      requestId: "r3",
    });
    expect(review.text).toBe("Trustees raised tuition to $1,600 after a vote in Gray Chapel.");
    expect(review.unsupported).toBe(1);
    expect(review.flags.map((f) => f.kind)).toEqual(["check_not_supported"]);
  });

  it("flags a cited sentence its article contradicts, leaving it and its citation as written", async () => {
    create.mockResolvedValue(
      reply([
        {
          id: "s0",
          verdict: "contradicted",
          support: ["A"],
          evidence: "raised tuition to $1,600",
          correction: "Trustees raised tuition to $1,600.",
        },
      ])
    );
    const review = await reviewAnswer({
      pieces: [
        piece("Trustees raised tuition to $1,800.", [tuition.id]),
        piece(" Students protested."),
      ],
      sources: [tuition],
      signal,
      requestId: "r4",
    });
    expect(review.text).toBe("Trustees raised tuition to $1,800. [1960-02-02-2] Students protested.");
    expect(review.contradicted).toBe(1);
    expect(review.flags.map((f) => [f.kind, f.detail])).toEqual([
      ["figure_not_in_cited_article", "$1,800"],
      ["check_contradicted", "raised tuition to $1,600 → Trustees raised tuition to $1,600."],
    ]);
  });

  it("leaves the answer as written when the check fails", async () => {
    create.mockRejectedValue(new Error("overloaded"));
    const review = await reviewAnswer({
      pieces: [piece("Trustees raised tuition to $1,600 in 1960.")],
      sources: [tuition],
      signal,
      requestId: "r5",
    });
    expect(review.text).toBe("Trustees raised tuition to $1,600 in 1960.");
    expect(review.checked).toBe(false);
  });

  it("makes no call when every fact is cited and nothing is flagged", async () => {
    const review = await reviewAnswer({
      pieces: [piece("Trustees raised tuition to $1,600.", [tuition.id])],
      sources: [tuition],
      signal,
      requestId: "r6",
    });
    expect(create).not.toHaveBeenCalled();
    expect(review.text).toBe("Trustees raised tuition to $1,600. [1960-02-02-2]");
  });
});
