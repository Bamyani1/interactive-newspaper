/**
 * Guided tours: stops written from Transcript clippings, each with one small
 * game (guess the year, pick one, true or false, or find it on the map), a
 * score, and a passport of stamps kept in this browser.
 */
import toursData from "@/features/campus-map/data/tours.json";
import { BUILDING_BY_ID } from "./buildings";

export type Game =
  | { type: "year"; question: string; options: number[]; answer: number; explain: string }
  | { type: "pick"; question: string; options: string[]; answer: number; explain: string }
  | { type: "truefalse"; statement: string; answer: boolean; explain: string }
  | {
      type: "spot";
      question: string;
      /** full-resolution image pixels; r is how close a tap must land */
      target: { x: number; y: number; r: number };
      explain: string;
    };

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
  game: Game;
}

export interface Tour {
  id: string;
  title: string;
  blurb: string;
  /** what the passport stamp says */
  stamp: string;
  stops: TourStop[];
}

export const TOURS = (toursData as { tours: Tour[] }).tours;

/** Taps allowed on a spot-it game before the answer is shown */
export const SPOT_TRIES = 3;

/** How a stop's game went */
export interface GameResult {
  correct: boolean;
  /** the option picked (index, year or true/false); for spot-it, the taps */
  picked?: number | boolean;
  taps?: [number, number][];
}

/** Whether a choice answers the game */
export function isRight(game: Game, picked: number | boolean): boolean {
  if (game.type === "truefalse") return picked === game.answer;
  if (game.type === "year" || game.type === "pick") return picked === game.answer;
  return false;
}

/** Whether a tap (image pixels) finds a spot-it game's target */
export function spotHit(game: Game, x: number, y: number): boolean {
  if (game.type !== "spot") return false;
  return Math.hypot(x - game.target.x, y - game.target.y) <= game.target.r;
}

/** The stop's place on the sheet, as the middle of its drawn outline (image pixels) */
export function stopPoint(stop: TourStop): [number, number] | null {
  const b = BUILDING_BY_ID.get(stop.placeId);
  return b ? [b.box.x + b.box.w / 2, b.box.y + b.box.h / 2] : null;
}

/** One point a stop's game won: right first time, or found on the map */
export function scoreOf(results: Record<number, GameResult>): number {
  return Object.values(results).filter((r) => r.correct).length;
}

// ---------- passport ----------

const PASSPORT_KEY = "campus-map-passport";

/** Tour id -> best score, out of how many, and when it was first stamped */
export type Passport = Record<string, { score: number; of: number; at: string }>;

export function readPassport(): Passport {
  try {
    const raw = window.localStorage.getItem(PASSPORT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Passport) : {};
  } catch {
    return {};
  }
}

/** Stamp a finished tour, keeping the best score. Returns the passport as saved. */
export function stampPassport(tourId: string, score: number, of: number, today: string): Passport {
  const passport = readPassport();
  const was = passport[tourId];
  passport[tourId] = {
    score: Math.max(score, was?.score ?? 0),
    of,
    at: was?.at ?? today,
  };
  try {
    window.localStorage.setItem(PASSPORT_KEY, JSON.stringify(passport));
  } catch {
    /* private browsing: the stamp lasts this visit */
  }
  return passport;
}
