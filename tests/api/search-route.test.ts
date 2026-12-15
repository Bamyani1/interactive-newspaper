import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/src/lib/db", () => ({
  searchArticles: vi.fn(),
  suggestSearchQuery: vi.fn(),
}));

vi.mock("@/src/lib/duplicate-copies", () => ({
  getHiddenCopyIds: vi.fn(),
}));

// Buckets created at import time. Recorded in a plain array rather than on a
// spy because the suite's vi.clearAllMocks() would erase spy call history
// before any assertion could read it.
const { rateLimiterBuckets } = vi.hoisted(() => ({ rateLimiterBuckets: [] as string[] }));

vi.mock("@/src/lib/rate-limit", () => ({
  createRateLimiter: (options: { bucket: string }) => {
    rateLimiterBuckets.push(options.bucket);
    return async () => ({
      allowed: true,
      limit: 20,
      remaining: 19,
      resetAt: Date.now() + 60_000,
    });
  },
  getClientIp: () => "127.0.0.1",
}));

import { GET } from "@/src/app/api/search/route";
import { searchArticles, suggestSearchQuery } from "@/src/lib/db";
import { getHiddenCopyIds } from "@/src/lib/duplicate-copies";

function makeRequest(qs: string): NextRequest {
  return new NextRequest(`http://localhost:3000/api/search?${qs}`);
}

describe("GET /api/search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getHiddenCopyIds as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (searchArticles as ReturnType<typeof vi.fn>).mockResolvedValue({
      results: [
        {
          id: "1960-01-13-0",
          editionDate: "1960-01-13",
          category: "News",
          headline: "Test",
          summary: "Summary",
          byline: null,
          snippet: "snippet",
          rank: 0.5,
        },
      ],
      total: 1,
    });
  });

  it("leaves rate limiting to the middleware", async () => {
    // The route used to build its own 20/min bucket on top of the
    // middleware's, so every search cost two Neon writes and the two limits
    // disagreed. Middleware is now the single gate.
    expect(rateLimiterBuckets).toEqual([]);
  });

  it("returns 400 when q is missing", async () => {
    const response = await GET(makeRequest(""));
    const body = await response.json();
    expect(response.status).toBe(400);
    expect(body.error).toMatch(/missing/i);
    expect(body.requestId).toBeDefined();
  });

  it("stamps a UUID request id, not 8 characters of Math.random()", async () => {
    const a = await (await GET(makeRequest(""))).json();
    const b = await (await GET(makeRequest(""))).json();
    expect(a.requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect(a.requestId).not.toBe(b.requestId);
  });

  it("returns 400 when q is empty after trim", async () => {
    const response = await GET(makeRequest("q=%20%20%20"));
    const body = await response.json();
    expect(response.status).toBe(400);
    expect(body.error).toMatch(/missing/i);
  });

  it("returns 400 when q exceeds 200 characters", async () => {
    const longQ = "a".repeat(201);
    const response = await GET(makeRequest(`q=${longQ}`));
    const body = await response.json();
    expect(response.status).toBe(400);
    expect(body.error).toMatch(/too long/i);
    expect(body.error).toContain("201");
    expect(body.requestId).toBeDefined();
  });

  it("accepts q at exactly 200 characters", async () => {
    const okQ = "a".repeat(200);
    const response = await GET(makeRequest(`q=${okQ}`));
    expect(response.status).toBe(200);
  });

  it("returns 200 with structured results on success", async () => {
    const response = await GET(makeRequest("q=Kennedy"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.query).toBe("Kennedy");
    expect(body.results).toHaveLength(1);
    expect(body.pagination).toEqual({
      total: 1,
      limit: 20,
      offset: 0,
      hasMore: false,
    });
  });

  it("returns 504 with cause='timeout' when DB call hangs", async () => {
    (searchArticles as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise(() => {}));

    vi.useFakeTimers();
    try {
      // Pre-attach a catch so vitest doesn't see an unhandled rejection
      // window between the timer firing and the await landing.
      let captured: Response | undefined;
      const settled = GET(makeRequest("q=hangs")).then((r) => {
        captured = r;
      });
      await vi.advanceTimersByTimeAsync(8_100);
      await settled;
      expect(captured).toBeDefined();
      const response = captured!;
      const body = await response.json();
      expect(response.status).toBe(504);
      expect(body.cause).toBe("timeout");
      expect(body.requestId).toBeDefined();
      expect(body.error).toMatch(/took too long/i);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns 500 with cause='internal_error' on generic DB failure", async () => {
    (searchArticles as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Neon connection refused")
    );

    const response = await GET(makeRequest("q=test"));
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.cause).toBe("internal_error");
    expect(body.requestId).toBeDefined();
    expect(body.error).toMatch(/search failed/i);
  });

  it("respects limit and offset query params", async () => {
    await GET(makeRequest("q=test&limit=5&offset=10"));
    expect(searchArticles).toHaveBeenCalledWith(expect.objectContaining({ limit: 5, offset: 10 }));
  });

  it("caps limit at 100", async () => {
    await GET(makeRequest("q=test&limit=999"));
    expect(searchArticles).toHaveBeenCalledWith(expect.objectContaining({ limit: 100 }));
  });

  it("leaves out the second copies of stories printed twice", async () => {
    (getHiddenCopyIds as ReturnType<typeof vi.fn>).mockResolvedValue(["1960-02-24-54"]);
    await GET(makeRequest("q=brown+jug"));
    expect(searchArticles).toHaveBeenCalledWith(
      expect.objectContaining({ query: "brown jug", hiddenIds: ["1960-02-24-54"] })
    );
  });

  it("forwards filters to searchArticles", async () => {
    await GET(makeRequest("q=test&category=News&start_date=1960-01-01&end_date=1969-12-31"));
    expect(searchArticles).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "test",
        category: "News",
        startDate: "1960-01-01",
        endDate: "1969-12-31",
      })
    );
  });

  it("offers a nearby spelling when nothing matched", async () => {
    (searchArticles as ReturnType<typeof vi.fn>).mockResolvedValue({ results: [], total: 0 });
    (suggestSearchQuery as ReturnType<typeof vi.fn>).mockResolvedValue("homecoming");

    const body = await (await GET(makeRequest("q=homcoming&category=News"))).json();

    expect(body.suggestion).toBe("homecoming");
    expect(suggestSearchQuery).toHaveBeenCalledWith(
      expect.objectContaining({ query: "homcoming", category: "News" })
    );
  });

  it("looks for no suggestion when the search found something", async () => {
    const body = await (await GET(makeRequest("q=test"))).json();

    expect(body.suggestion).toBeNull();
    expect(suggestSearchQuery).not.toHaveBeenCalled();
  });
});
