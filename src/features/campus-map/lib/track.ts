/**
 * Map events for Vercel Web Analytics: which places, stories and tours people
 * open. Names and ids only; nothing about the reader.
 */
import { track as vercelTrack } from "@vercel/analytics";

export type MapEvent =
  | "map_place_open"
  | "map_story_open"
  | "map_ask"
  | "map_years_open"
  | "map_since_open"
  | "map_compare_open"
  | "map_tour_start"
  | "map_tour_finish";

export function track(event: MapEvent, data: Record<string, string | number>) {
  try {
    vercelTrack(event, data);
  } catch {
    /* analytics must never break the map */
  }
}
