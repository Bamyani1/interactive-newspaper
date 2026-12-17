/**
 * Map events: which places, stories and tours people open. Names and ids
 * only; nothing about the reader. They go to the site's own usage log, and to
 * Vercel Web Analytics, which keeps them only on a paid plan.
 */
import { track as vercelTrack } from "@vercel/analytics";
import { track as siteTrack } from "@/src/lib/analytics/client";

export type MapEvent =
  | "map_place_open"
  | "map_story_open"
  | "map_ask"
  | "map_years_open"
  | "map_since_open"
  | "map_tour_start"
  | "map_tour_finish"
  | "map_tour_exit";

export function track(event: MapEvent, data: Record<string, string | number>) {
  siteTrack(event, data);
  try {
    vercelTrack(event, data);
  } catch {
    /* analytics must never break the map */
  }
}
