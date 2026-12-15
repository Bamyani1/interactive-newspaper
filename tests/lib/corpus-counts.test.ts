import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { coverage } = vi.hoisted(() => ({ coverage: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn }));
vi.mock("@/src/lib/db", () => ({ queryArchiveCoverage: coverage }));

import { FALLBACK_CORPUS, readCorpusCounts } from "@/src/lib/corpus-counts";

describe("readCorpusCounts", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgres://example");
    coverage.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads the counts and the years the archive spans", async () => {
    coverage.mockResolvedValue({
      editionCount: 370,
      articleCount: 12_300,
      earliestEditionDate: "1950-01-11",
      latestEditionDate: "2006-04-20",
    });
    expect(await readCorpusCounts()).toEqual({
      editionCount: 370,
      articleCount: 12_300,
      firstYear: 1950,
      lastYear: 2006,
    });
  });

  it("falls back when the database fails or counts nothing", async () => {
    coverage.mockRejectedValueOnce(new Error("timeout"));
    expect(await readCorpusCounts()).toEqual(FALLBACK_CORPUS);

    coverage.mockResolvedValueOnce({ editionCount: 0, articleCount: 0 });
    expect(await readCorpusCounts()).toEqual(FALLBACK_CORPUS);
  });

  it("doesn't touch the database without one configured", async () => {
    vi.stubEnv("DATABASE_URL", "");
    expect(await readCorpusCounts()).toEqual(FALLBACK_CORPUS);
    expect(coverage).not.toHaveBeenCalled();
  });
});
