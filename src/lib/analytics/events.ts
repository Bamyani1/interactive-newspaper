// Event names the site_events log accepts. Shared by the browser tracker and
// the server, so a typo fails typecheck instead of being dropped silently.

export const CLIENT_EVENT_TYPES = [
  // every page
  "page_view",
  "page_leave",
  "link_click",
  "ui_click",
  "not_found",
  "client_error",
  // home
  "home_open_issue",
  "home_change_edition",
  // edition reader
  "article_open",
  "photo_open",
  "section_switch",
  "edition_nav",
  // ask
  "ask_suggestion",
  "ask_source_open",
  "ask_export",
  "ask_copy",
  "ask_regenerate",
  "ask_new_chat",
  "ask_history_open",
  // map (sent through src/features/campus-map/lib/track.ts)
  "map_place_open",
  "map_story_open",
  "map_ask",
  "map_years_open",
  "map_since_open",
  "map_tour_start",
  "map_tour_finish",
  "map_tour_exit",
  // search
  "search_result_click",
  "search_load_more",
] as const;

export const SERVER_EVENT_TYPES = ["ask_question", "ask_feedback", "search"] as const;

export type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number];
export type ServerEventType = (typeof SERVER_EVENT_TYPES)[number];

const clientTypes: ReadonlySet<string> = new Set(CLIENT_EVENT_TYPES);
export function isClientEventType(value: unknown): value is ClientEventType {
  return typeof value === "string" && clientTypes.has(value);
}

export type EventDetail = Record<string, string | number | boolean | null>;

/** Request headers the browser adds to Ask and search calls. */
export const TRACKING_HEADERS = {
  visitor: "x-transcript-visitor",
  session: "x-transcript-session",
  automation: "x-transcript-automation",
  notrack: "x-transcript-notrack",
} as const;

/** Random ids the browser makes: letters, digits and dashes only. */
export function isTrackingId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9-]{8,64}$/.test(value);
}
