import type { Metadata } from "next";
import AskWorkspace from "./AskWorkspace";
import { readCorpusCounts } from "@/src/lib/corpus-counts";

export const metadata: Metadata = { title: "Ask the Archive — The Transcript Archive" };

// Revalidate the server-provided daily prompt seed without letting the client
// clock diverge from the HTML that React hydrates. The corpus counts below
// ride the same window.
export const revalidate = 3_600;

export default async function AskPage() {
  const suggestionDate = new Date().toISOString().slice(0, 10);
  const corpus = await readCorpusCounts();
  return <AskWorkspace suggestionDate={suggestionDate} corpus={corpus} />;
}
