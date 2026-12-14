/**
 * Guided tours: stops written from Transcript clippings, walked at the
 * reader's own pace.
 */
import toursData from "@/features/campus-map/data/tours.json";
import { BUILDING_BY_ID } from "./buildings";

export interface TourClip {
  articleId: string;
  editionDate: string;
  headline: string;
  quote: string;
  /** shown instead of the headline when the archive's headline reads badly */
  title?: string;
}

export interface TourStop {
  placeId: string;
  title: string;
  text: string;
  clip?: TourClip;
}

export interface Tour {
  id: string;
  title: string;
  blurb: string;
  stops: TourStop[];
}

export const TOURS = (toursData as { tours: Tour[] }).tours;

/** The stop's place on the sheet, as the middle of its drawn outline (image pixels) */
export function stopPoint(stop: TourStop): [number, number] | null {
  const b = BUILDING_BY_ID.get(stop.placeId);
  return b ? [b.box.x + b.box.w / 2, b.box.y + b.box.h / 2] : null;
}
