import { describe, it, expect } from "vitest";
import {
  normalizeArticles,
  type RawArticle,
} from "../../src/features/news-feed/lib/normalize-articles";

describe("normalizeArticles", () => {
  it("normalizes malformed article payloads so click rendering stays stable", () => {
    const raw = [
      {
        id: "",
        headline: "Malformed row",
        summary: null,
        fullText: null,
        category: "campus news",
        byline: null,
        page: 2,
        imageUrl: null,
        imageCaption: null,
        isHero: null,
        isFeatured: undefined,
      },
    ] as unknown as RawArticle[];

    const result = normalizeArticles(raw, "1987-10-14");

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("1987-10-14-article-2-0");
    expect(result[0].category).toBe("Campus News");
    expect(result[0].headline).toBe("Malformed row");
    expect(result[0].summary).toBe("");
    expect(result[0].fullText).toBe("");
    expect(result[0].isHero).toBe(false);
    expect(result[0].isFeatured).toBe(false);
  });

  it("normalizes Photography category to Arts & Entertainment and preserves empty headline for photo-only articles", () => {
    const raw = [
      {
        id: "photo-1",
        headline: "",
        summary: "",
        fullText: "",
        category: "Photography",
        byline: null,
        page: 2,
        imageUrls: ["/api/editions/1970-05-06/images/photo1.jpg"],
        imageCaptions: ["Students on campus"],
        imageCaption: "Students on campus",
        isHero: false,
        isFeatured: false,
      },
      {
        id: "photo-2",
        headline: "",
        summary: "",
        fullText: "",
        category: "photography",
        byline: null,
        page: 3,
        imageUrls: ["/api/editions/1970-05-06/images/photo2.jpg"],
        imageCaptions: ["Library exterior"],
        imageCaption: "Library exterior",
        isHero: false,
        isFeatured: false,
      },
    ] as unknown as RawArticle[];

    const result = normalizeArticles(raw, "1970-05-06");

    expect(result).toHaveLength(2);
    // Photo-only articles keep empty headline (not "Untitled Article")
    expect(result[0].headline).toBe("");
    expect(result[1].headline).toBe("");
    // Photography normalizes to Arts & Entertainment (both cases)
    expect(result[0].category).toBe("Arts & Entertainment");
    expect(result[1].category).toBe("Arts & Entertainment");
  });

  it("defaults to Untitled Article when headline is missing and there are no images", () => {
    const raw = [
      {
        id: "missing",
        headline: "",
        summary: "",
        fullText: "<p>some body</p>",
        category: "News",
        byline: null,
        page: 1,
        imageUrls: [],
        imageCaptions: [],
        isHero: false,
        isFeatured: false,
      },
    ] as unknown as RawArticle[];

    const result = normalizeArticles(raw, "1965-04-01");
    expect(result[0].headline).toBe("Untitled Article");
    expect(result[0].category).toBe("News");
  });

  it("falls back to singular imageUrl when imageUrls is missing", () => {
    const raw = [
      {
        id: "single",
        headline: "Has Image",
        summary: "",
        fullText: "",
        category: "Sports",
        byline: null,
        page: 1,
        imageUrl: "/api/editions/1980-09-15/images/team.jpg",
        imageCaption: "team photo",
        imageCaptions: [],
        isHero: false,
        isFeatured: false,
      },
    ] as unknown as RawArticle[];

    const result = normalizeArticles(raw, "1980-09-15");
    expect(result[0].imageUrls).toEqual(["/api/editions/1980-09-15/images/team.jpg"]);
    expect(result[0].category).toBe("Sports");
  });

  describe("lead story and duplicates", () => {
    const body = (opening: string) =>
      `<p>${opening} ${"The committee met for two hours. ".repeat(14)}</p>`;
    const row = (id: string, fields: Partial<RawArticle>): RawArticle => ({
      id,
      date: "1972-10-05",
      category: "Campus News",
      headline: id,
      summary: "",
      fullText: body(`Report ${id}: students gathered on Thursday.`),
      imageUrls: [],
      imageCaptions: [],
      page: 1,
      isHero: false,
      isFeatured: false,
      ...fields,
    });
    const lead = (articles: { id: string; isHero: boolean }[]) =>
      articles.filter((a) => a.isHero).map((a) => a.id);

    it("leads with the first Top Story that reads as an article when the lead is a caption", () => {
      const result = normalizeArticles(
        [
          row("caption", {
            headline: "SARGENT SHRIVER spoke to students",
            fullText: "<p>Shriver at the podium.</p>",
            isHero: true,
            isFeatured: true,
          }),
          row("letter", { category: "Opinion", headline: "Letter", isFeatured: true }),
          row("story", { headline: "Michals Named Athlete of Week", isFeatured: true }),
        ],
        "1972-10-05"
      );
      expect(lead(result)).toEqual(["story"]);
      expect(result.find((a) => a.id === "caption")?.isFeatured).toBe(true);
    });

    it("keeps a lead that reads as a piece, opinion and caps lead-ins included", () => {
      for (const hero of [
        row("editorial", { category: "Opinion", headline: "Action Invites Criticism" }),
        row("review", {
          headline: "THE LIMELITERS",
          fullText: body("THE LIMELITERS, armed with an assortment of songs,"),
        }),
      ]) {
        const result = normalizeArticles(
          [{ ...hero, isHero: true, isFeatured: true }, row("other", { isFeatured: true })],
          "1962-10-31"
        );
        expect(lead(result)).toEqual([hero.id]);
      }
    });

    it("keeps the OCR's lead when no Top Story qualifies", () => {
      const result = normalizeArticles(
        [
          row("caption", { headline: "In Step", fullText: "<p>Dancers.</p>", isHero: true }),
          row("short", { fullText: "<p>Too short to lead.</p>", isFeatured: true }),
        ],
        "1981-05-28"
      );
      expect(lead(result)).toEqual(["caption"]);
    });

    it("shows a story printed twice once, in the first copy's place, and keeps the hidden id", () => {
      const text = body("I am writing this article from within the bowels of Beeghly hell,");
      const result = normalizeArticles(
        [
          row("teaser", { fullText: text.slice(0, 220) + "</p>", isFeatured: true }),
          row("middle", {}),
          row("full", { page: 5, fullText: text }),
        ],
        "1992-05-01"
      );
      expect(result.map((a) => a.id)).toEqual(["full", "middle"]);
      expect(result[0]).toMatchObject({ isFeatured: true, aliasIds: ["teaser"] });
    });

    it("prefers the copy with a real headline over a caption headline", () => {
      const text = body("The music department will present scenes from three operas.");
      const result = normalizeArticles(
        [
          row("caption", {
            headline: "Pictured here (L to R) are freshman Ted McGraner",
            fullText: text,
          }),
          row("story", { headline: "Music Department to Present Operatic Scenes", fullText: text }),
        ],
        "1986-01-31"
      );
      expect(result.map((a) => a.id)).toEqual(["story"]);
    });

    it("keeps different letters that share a headline", () => {
      const result = normalizeArticles(
        [
          row("a", {
            headline: "Dear Editor,",
            category: "Opinion",
            fullText: body("The parking plan fails."),
          }),
          row("b", {
            headline: "Dear Editor,",
            category: "Opinion",
            fullText: body("Our team deserves more."),
          }),
        ],
        "2000-04-19"
      );
      expect(result).toHaveLength(2);
    });
  });
});
