import type { Metadata } from "next";
import { SearchPageClient } from "./SearchPageClient";
import { readCorpusCounts } from "@/src/lib/corpus-counts";

export const metadata: Metadata = { title: "Search — The Transcript Archive" };

export default async function SearchPage() {
  return <SearchPageClient corpus={await readCorpusCounts()} />;
}
