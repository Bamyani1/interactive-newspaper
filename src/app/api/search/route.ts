import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { searchArticles, suggestSearchQuery } from "@/src/lib/db";
import { getHiddenCopyIds } from "@/src/lib/duplicate-copies";
import { trackServerEvent } from "@/src/lib/analytics/record";

const MAX_QUERY_LENGTH = 200;
const SEARCH_TIMEOUT_MS = 8_000;

function newRequestId(): string {
  return randomUUID();
}

function clampParam(raw: string | null, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

// Rate limiting lives in middleware.ts (the `mw-search` bucket, 20/min per
// IP) — not here. A second bucket in this route meant two Neon writes per
// search and two limits to keep in agreement.
export async function GET(request: NextRequest) {
  const requestId = newRequestId();
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim();

  if (!q) {
    return NextResponse.json(
      { error: "Missing required query parameter: q", requestId },
      { status: 400 }
    );
  }

  // Length cap protects the FTS index against absurdly long queries that
  // could starve the DB connection (no upper bound on websearch_to_tsquery).
  if (q.length > MAX_QUERY_LENGTH) {
    return NextResponse.json(
      {
        error: `Query too long (${q.length} chars). Maximum is ${MAX_QUERY_LENGTH}.`,
        requestId,
      },
      { status: 400 }
    );
  }

  const category = url.searchParams.get("category") || undefined;
  const startDate = url.searchParams.get("start_date") || undefined;
  const endDate = url.searchParams.get("end_date") || undefined;
  // parseInt returns NaN for junk, and NaN survives both Math.min and
  // Math.max — it used to reach LIMIT/OFFSET and fail in Postgres. Same
  // guard shape as /api/editions.
  const limit = clampParam(url.searchParams.get("limit"), 20, 1, 100);
  const offset = clampParam(url.searchParams.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER);

  // Wrap the DB call in a timeout race so a hung Neon request can't block
  // /api/search forever. 504 on fire matches /api/ask retrieval semantics.
  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("Search timeout")), SEARCH_TIMEOUT_MS)
  );

  try {
    const { results, total } = await Promise.race([
      // a story printed twice shows once, as in the reader
      getHiddenCopyIds().then((hiddenIds) =>
        searchArticles({
          query: q,
          category,
          startDate,
          endDate,
          limit,
          offset,
          hiddenIds,
        })
      ),
      timeoutPromise,
    ]);
    // nothing found: offer the closest spelling the archive uses, if any
    const suggestion =
      total === 0 && offset === 0
        ? await Promise.race([
            suggestSearchQuery({ query: q, category, startDate, endDate }),
            timeoutPromise,
          ])
        : null;

    // Usage log: new searches only; "Load more" is logged by the page.
    if (offset === 0) {
      trackServerEvent(request, "search", {
        q,
        category: category ?? null,
        start: startDate ?? null,
        end: endDate ?? null,
        total,
        suggestion: suggestion ?? null,
      });
    }

    return NextResponse.json({
      query: q,
      suggestion,
      results,
      pagination: {
        total,
        limit,
        offset,
        hasMore: offset + limit < total,
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Search timeout") {
      console.warn(`[search requestId=${requestId}] timed out after ${SEARCH_TIMEOUT_MS}ms`);
      return NextResponse.json(
        {
          error: "Search took too long. Please try a more specific query.",
          cause: "timeout",
          requestId,
        },
        { status: 504 }
      );
    }
    console.error(`[search requestId=${requestId}] failed:`, error);
    return NextResponse.json(
      {
        error: "Search failed. Please try again.",
        cause: "internal_error",
        requestId,
      },
      { status: 500 }
    );
  }
}
