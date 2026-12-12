import { describe, expect, it, vi } from "vitest";

vi.mock("@/src/lib/db", () => ({}));
vi.mock("@/src/lib/embeddings", () => ({}));
vi.mock("@/src/lib/reranker", () => ({}));
vi.mock("@/src/lib/retrieval", () => ({}));

import { planPeriods } from "@/src/lib/evidence";
import type { ReformulatedQuery } from "@/src/lib/query-reformulator";

function plan(overrides: Partial<ReformulatedQuery> = {}): ReformulatedQuery {
  return {
    embeddingQuery: "q",
    ftsQuery: "q",
    mode: "text",
    complexity: "complex",
    coverageIntent: "none",
    questionType: "broad",
    ...overrides,
  };
}

const labels = (periods: { label: string }[]) => periods.map((p) => p.label);

describe("planPeriods", () => {
  it("searches a broad question with no years in every decade the archive holds", () => {
    expect(labels(planPeriods(plan(), {}))).toEqual([
      "1950s",
      "1960s",
      "1970s",
      "1980s",
      "1990s",
      "2000s",
    ]);
  });

  it("keeps the periods a comparison names", () => {
    const periods = planPeriods(
      plan({
        periods: [
          { startDate: "1950-01-01", endDate: "1959-12-31" },
          { startDate: "2000-01-01", endDate: "2006-12-31" },
        ],
      }),
      {}
    );
    expect(labels(periods)).toEqual(["1950s", "2000s"]);
  });

  it("covers an event-implied span and the decade before it", () => {
    const periods = planPeriods(
      plan({ impliedStartDate: "1972-01-01", impliedEndDate: "2006-12-31" }),
      {}
    );
    expect(labels(periods)).toEqual(["1962–1969", "1970s", "1980s", "1990s", "2000s"]);
  });

  it("splits a stated range of more than three years into decades, clipped to the range", () => {
    expect(
      labels(planPeriods(plan(), { startDate: "1965-01-01", endDate: "1984-12-31" }))
    ).toEqual(["1965–1969", "1970s", "1980–1984"]);
    expect(planPeriods(plan(), { startDate: "1985-01-01", endDate: "1985-12-31" })).toEqual([
      { startDate: "1985-01-01", endDate: "1985-12-31", label: "1985" },
    ]);
  });

  it("labels a period that is not whole years by its months or days", () => {
    const label = (startDate: string, endDate: string) =>
      labels(planPeriods(plan({ questionType: "lookup" }), { startDate, endDate }))[0];
    expect(label("1970-01-01", "1971-03-31")).toBe("January 1970–March 1971");
    expect(label("1970-01-01", "1970-03-31")).toBe("January–March 1970");
    expect(label("1970-04-01", "1970-04-30")).toBe("April 1970");
    expect(label("1969-12-05", "1970-01-20")).toBe("December 5, 1969 to January 20, 1970");
    expect(label("1965-01-01", "1966-12-31")).toBe("1965–1966");
  });

  it("searches a lookup once, over the whole range or the filter", () => {
    expect(planPeriods(plan({ questionType: "lookup" }), {})).toEqual([
      { startDate: "1950-01-01", endDate: "2006-12-31", label: "all" },
    ]);
  });
});
