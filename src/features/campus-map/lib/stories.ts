/**
 * Transcript stories picked for each building on the map. The lists are
 * written by `npm run map:stories` and reviewed by hand before they ship.
 */
import storiesData from "@/features/campus-map/data/building-stories.json";

export type StoryKind = "about" | "moment";

export interface BuildingStory {
  articleId: string;
  /** YYYY-MM-DD */
  editionDate: string;
  headline: string;
  kind: StoryKind;
  /** One line on why the story belongs to the building */
  reason: string;
}

/** What the reader needs to open a story */
export type StoryRef = Pick<BuildingStory, "articleId" | "editionDate" | "headline">;

/** A Transcript photo of the building, chosen by hand; opens its story */
export interface BuildingPhoto extends StoryRef {
  src: string;
  caption: string;
}

export interface BuildingStoryList {
  stories: BuildingStory[];
  /** Article ids removed in review; reruns never bring them back */
  excluded: string[];
  /** Shown on the building's card; reruns keep it */
  photo: BuildingPhoto | null;
}

export interface BuildingStoriesFile {
  generatedAt: string | null;
  model: string | null;
  buildings: Record<string, BuildingStoryList>;
}

const data = storiesData as BuildingStoriesFile;

export function storiesFor(buildingId: string): BuildingStory[] {
  return data.buildings[buildingId]?.stories ?? [];
}

export function photoFor(buildingId: string): BuildingPhoto | null {
  return data.buildings[buildingId]?.photo ?? null;
}

/** "1960-01-13" as "Jan 13, 1960", pinned to UTC so the day never shifts. */
export function formatStoryDate(date: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}
