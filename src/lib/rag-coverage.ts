import type { CoverageIntent } from "@/src/lib/query-reformulator";

/** One period of a comparison and what the archive holds for it. */
export interface ArchiveCoveragePeriod {
  startDate: string;
  endDate: string;
  editionCount: number;
  articleCount: number;
}

export interface ArchiveCoverage {
  /** "comparison" when only the question's separate periods called for scope. */
  intent: Exclude<CoverageIntent, "none"> | "comparison";
  editionCount: number;
  articleCount: number;
  earliestEditionDate: string | null;
  latestEditionDate: string | null;
  requestedStartDate?: string;
  requestedEndDate?: string;
  category?: string;
  corpusVersion: string;
  retrievalTarget: "versioned";
  /** Pre-computed chronological digest of the requested year, when the
   * question targets a single archive year. Trusted guidance, never
   * citable evidence. */
  yearDigest?: string;
  /**
   * Per-period scope when the question compares separate periods. The
   * single span above runs from the first to the last and so counts every
   * issue in between, which for "the 1960s versus the 1990s" is mostly the
   * 1970s and 1980s.
   */
  periods?: ArchiveCoveragePeriod[];
}
