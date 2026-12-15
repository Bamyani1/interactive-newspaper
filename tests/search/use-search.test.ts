import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useSearch } from "@/features/search/hooks/useSearch";

const result = (id: string) => ({
  id,
  editionDate: "1960-01-13",
  category: "Sports",
  headline: id,
  summary: "",
  byline: null,
  snippet: "",
  rank: 1,
});

const page = (ids: string[], hasMore: boolean) =>
  new Response(
    JSON.stringify({
      results: ids.map(result),
      pagination: { total: 40, limit: 20, offset: 0, hasMore },
    }),
    { status: 200 }
  );

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/search");
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

const requested = (call: number) =>
  new URL(String(fetchMock.mock.calls[call][0]), "http://x").searchParams;

describe("useSearch", () => {
  it("keeps the suggestion for a search that found nothing, and drops it when cleared", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [],
          suggestion: "homecoming",
          pagination: { total: 0, limit: 20, offset: 0, hasMore: false },
        }),
        { status: 200 }
      )
    );
    const { result: hook } = renderHook(() => useSearch({ debounceMs: 0 }));

    act(() => hook.current.setQuery("homcoming"));
    await waitFor(() => expect(hook.current.suggestion).toBe("homecoming"));

    act(() => hook.current.setQuery(""));
    expect(hook.current.suggestion).toBeNull();
  });

  it("starts from the search in the address bar", async () => {
    window.history.replaceState(null, "", "/search?q=football&category=Sports&from=1960-01-01");
    fetchMock.mockResolvedValue(page(["a"], false));

    const { result: hook } = renderHook(() => useSearch({ debounceMs: 0 }));

    await waitFor(() => expect(hook.current.results).toHaveLength(1));
    expect(hook.current.query).toBe("football");
    expect(requested(0).get("q")).toBe("football");
    expect(requested(0).get("category")).toBe("Sports");
    expect(requested(0).get("start_date")).toBe("1960-01-01");
  });

  it("writes the search to the address bar", async () => {
    fetchMock.mockResolvedValue(page(["a"], false));
    const { result: hook } = renderHook(() => useSearch({ debounceMs: 0 }));

    act(() => hook.current.setQuery("homecoming"));

    await waitFor(() => expect(window.location.search).toBe("?q=homecoming"));
  });

  it("says to wait when searches are rate limited", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 429 }));
    const { result: hook } = renderHook(() => useSearch({ debounceMs: 0 }));

    act(() => hook.current.setQuery("homecoming"));

    await waitFor(() => expect(hook.current.error?.message).toMatch(/too many searches/i));
  });

  it("keeps loaded results when Load More fails, and asks for the same page again", async () => {
    fetchMock.mockResolvedValueOnce(page(["a", "b"], true));
    const { result: hook } = renderHook(() => useSearch({ debounceMs: 0 }));
    act(() => hook.current.setQuery("homecoming"));
    await waitFor(() => expect(hook.current.results).toHaveLength(2));

    fetchMock.mockResolvedValueOnce(new Response("", { status: 500 }));
    act(() => hook.current.loadMore());
    await waitFor(() => expect(hook.current.error).not.toBeNull());
    expect(hook.current.results).toHaveLength(2);

    fetchMock.mockResolvedValueOnce(page(["c"], false));
    act(() => hook.current.loadMore());
    await waitFor(() => expect(hook.current.results).toHaveLength(3));
    expect(requested(1).get("offset")).toBe("2");
    expect(requested(2).get("offset")).toBe("2");
  });
});
