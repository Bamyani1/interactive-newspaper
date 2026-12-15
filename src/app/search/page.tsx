import type { Metadata } from "next";
import { SearchPageClient } from "./SearchPageClient";

export const metadata: Metadata = { title: "Search — The Transcript Archive" };

export default function SearchPage() {
  return <SearchPageClient />;
}
