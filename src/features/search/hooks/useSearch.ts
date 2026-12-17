"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import type { SearchResult, PaginationInfo } from "@/src/types";
import { track, trackingHeaders } from "@/src/lib/analytics/client";

interface UseSearchOptions {
  debounceMs?: number;
}

interface UseSearchResult {
  query: string;
  setQuery: (q: string) => void;
  category: string;
  setCategory: (c: string) => void;
  startDate: string;
  setStartDate: (d: string) => void;
  endDate: string;
  setEndDate: (d: string) => void;
  results: SearchResult[];
  pagination: PaginationInfo | null;
  isLoading: boolean;
  error: Error | null;
  /** a nearby spelling the archive uses, when the query found nothing */
  suggestion: string | null;
  loadMore: () => void;
}

const SEARCH_FAILED = "Search failed. Please try again.";
const TOO_MANY_SEARCHES = "Too many searches in a minute. Wait a moment and try again.";

// The search lives in the address bar so Back and shared links restore it.
const URL_KEYS = { q: "q", category: "category", startDate: "from", endDate: "to" } as const;

function writeUrl(values: Record<keyof typeof URL_KEYS, string>) {
  const params = new URLSearchParams();
  for (const [field, key] of Object.entries(URL_KEYS)) {
    const value = values[field as keyof typeof URL_KEYS].trim();
    if (value) params.set(key, value);
  }
  const next = `${window.location.pathname}${params.size ? `?${params}` : ""}`;
  if (next !== `${window.location.pathname}${window.location.search}`) {
    window.history.replaceState(window.history.state, "", next);
  }
}

export function useSearch(options: UseSearchOptions = {}): UseSearchResult {
  const { debounceMs = 500 } = options;

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [pagination, setPagination] = useState<PaginationInfo | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [suggestion, setSuggestion] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updateQuery = useCallback((nextQuery: string) => {
    setQuery(nextQuery);
    if (nextQuery.trim()) return;
    abortRef.current?.abort();
    if (timerRef.current) clearTimeout(timerRef.current);
    setResults([]);
    setPagination(null);
    setIsLoading(false);
    setError(null);
    setSuggestion(null);
  }, []);

  const fetchResults = useCallback(
    async (q: string, cat: string, start: string, end: string, currentOffset: number) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (!q.trim()) {
        setResults([]);
        setPagination(null);
        setIsLoading(false);
        setError(null);
        return;
      }

      setIsLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams({
          q: q.trim(),
          limit: "20",
          offset: String(currentOffset),
        });
        if (cat) params.set("category", cat);
        if (start) params.set("start_date", start);
        if (end) params.set("end_date", end);

        const res = await fetch(`/api/search?${params}`, {
          signal: controller.signal,
          headers: trackingHeaders(),
        });
        if (!res.ok) throw new Error(res.status === 429 ? TOO_MANY_SEARCHES : SEARCH_FAILED);

        const data = await res.json();

        setResults((prev) => (currentOffset === 0 ? data.results : [...prev, ...data.results]));
        setPagination(data.pagination);
        if (currentOffset === 0) setSuggestion(data.suggestion ?? null);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        const tooMany = err instanceof Error && err.message === TOO_MANY_SEARCHES;
        setError(new Error(tooMany ? TOO_MANY_SEARCHES : SEARCH_FAILED));
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    },
    []
  );

  // Start from the address bar (Back, shared links). Read after mount so the
  // server and client render the same empty form first.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    /* eslint-disable react-hooks/set-state-in-effect -- one-time read of the URL */
    setQuery(params.get(URL_KEYS.q) ?? "");
    setCategory(params.get(URL_KEYS.category) ?? "");
    setStartDate(params.get(URL_KEYS.startDate) ?? "");
    setEndDate(params.get(URL_KEYS.endDate) ?? "");
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  // Debounced search on query/filter changes
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    // the pause before searching is a wait, not "No results"
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (query.trim()) setIsLoading(true);

    timerRef.current = setTimeout(() => {
      writeUrl({ q: query, category, startDate, endDate });
      fetchResults(query, category, startDate, endDate, 0);
    }, debounceMs);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [query, category, startDate, endDate, debounceMs, fetchResults]);

  // Page from what is loaded, so a failed page is asked for again, not skipped.
  const loadMore = useCallback(() => {
    if (!pagination?.hasMore || isLoading) return;
    track("search_load_more", { q: query, offset: results.length });
    fetchResults(query, category, startDate, endDate, results.length);
  }, [pagination, isLoading, results.length, query, category, startDate, endDate, fetchResults]);

  return {
    query,
    setQuery: updateQuery,
    category,
    setCategory,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    results,
    pagination,
    isLoading,
    error,
    suggestion,
    loadMore,
  };
}
