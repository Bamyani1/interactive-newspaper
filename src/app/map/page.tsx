import type { Metadata } from "next";
import { PageShell } from "@/shared";
import { TimeControls } from "@/features/time-controls";
import { CampusMap, mapTiles } from "@/features/campus-map";

export const metadata: Metadata = {
  title: "Campus map, 1936 — The Transcript Archive",
  description:
    "The 1936 hand-drawn map of Ohio Wesleyan, restored, with Transcript stories about its buildings.",
};

export default function MapPage() {
  return (
    <PageShell variant="default" hasHeader>
      <TimeControls />
      <CampusMap tiles={mapTiles(process.env.IMAGE_BASE_URL)} />
    </PageShell>
  );
}
