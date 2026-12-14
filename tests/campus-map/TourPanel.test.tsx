/**
 * The tour sign, the tour list with its passport, a stop with its game, and the stamp at the end.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { TourProvider } from "@/features/campus-map/context/TourContext";
import { TourButton, TourDock } from "@/features/campus-map/components/TourPanel";
import { TOURS } from "@/features/campus-map/lib/tours";
import { BUILDING_BY_ID } from "@/features/campus-map/lib/buildings";

vi.mock("gsap", () => ({ gsap: { to: vi.fn(() => ({ kill: vi.fn() })) } }));
vi.mock("@vercel/analytics", () => ({ track: vi.fn() }));

const tour = TOURS[0];

function setup() {
  const onOpenStory = vi.fn();
  render(
    <TourProvider>
      <TourButton />
      <TourDock onOpenStory={onOpenStory} />
    </TourProvider>
  );
  return { onOpenStory };
}

function startFirstTour() {
  fireEvent.click(screen.getByRole("button", { name: "Take a guided tour" }));
  fireEvent.click(screen.getByRole("button", { name: new RegExp(tour.title) }));
}

describe("TourPanel", () => {
  beforeEach(() => localStorage.clear());

  it("opens a list of every tour, with stops and an empty passport", () => {
    setup();
    expect(screen.queryByRole("region", { name: "Guided tours" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Take a guided tour" }));
    const list = screen.getByRole("region", { name: "Guided tours" });
    for (const t of TOURS)
      expect(within(list).getByRole("button", { name: new RegExp(t.title) })).toHaveTextContent(
        `${t.stops.length} stops`
      );
    expect(within(list).getByText(`Your passport: 0 of ${TOURS.length} stamps.`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close the tours" }));
    expect(screen.queryByRole("region", { name: "Guided tours" })).not.toBeInTheDocument();
  });

  it("shows a stop: its place, title, text and game", () => {
    setup();
    startFirstTour();
    const stop = tour.stops[0];
    expect(screen.getByRole("region", { name: `Tour: ${tour.title}` })).toBeInTheDocument();
    expect(screen.getByText(BUILDING_BY_ID.get(stop.placeId)!.name)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: stop.title })).toBeInTheDocument();
    expect(screen.getByText(stop.text)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Your turn" })).toBeInTheDocument();
    expect(screen.getByText(`Stop 1 of ${tour.stops.length}`)).toBeInTheDocument();
    // the sign hides while a tour runs
    expect(screen.queryByRole("button", { name: "Take a guided tour" })).not.toBeInTheDocument();
  });

  it("opens a stop's clipping in the reader", () => {
    const { onOpenStory } = setup();
    startFirstTour();
    const i = tour.stops.findIndex((s) => s.clip);
    if (i < 0) return;
    fireEvent.click(screen.getByRole("button", { name: `Stop ${i + 1}: ${BUILDING_BY_ID.get(tour.stops[i].placeId)!.name}` }));
    fireEvent.click(screen.getByRole("button", { name: "Read the whole story" }));
    expect(onOpenStory).toHaveBeenCalledWith(expect.objectContaining({ articleId: tour.stops[i].clip!.articleId }));
  });

  it("reveals the answer and its fact once a choice is made", () => {
    setup();
    startFirstTour();
    const i = tour.stops.findIndex((s) => s.game.type !== "spot");
    const g = tour.stops[i].game;
    fireEvent.click(screen.getByRole("button", { name: `Stop ${i + 1}: ${BUILDING_BY_ID.get(tour.stops[i].placeId)!.name}` }));
    const label =
      g.type === "truefalse" ? (g.answer ? "True" : "False") : g.type === "year" ? String(g.answer) : g.type === "pick" ? g.options[g.answer] : "";
    fireEvent.click(screen.getByRole("button", { name: label }));
    expect(screen.getByText("Right!")).toBeInTheDocument();
    expect(screen.getByText(g.explain)).toBeInTheDocument();
    expect(screen.getByLabelText("Score: 1")).toBeInTheDocument();
  });

  it("asks for a tap on the map in a spot-it game", () => {
    setup();
    startFirstTour();
    const i = tour.stops.findIndex((s) => s.game.type === "spot");
    if (i < 0) return;
    fireEvent.click(screen.getByRole("button", { name: `Stop ${i + 1}: ${BUILDING_BY_ID.get(tour.stops[i].placeId)!.name}` }));
    expect(screen.getByText(/Tap the map where you think it is/)).toBeInTheDocument();
    expect(screen.getByText("3 tries left")).toBeInTheDocument();
  });

  it("ends with a stamp, the score and the passport", () => {
    setup();
    startFirstTour();
    for (let i = 0; i < tour.stops.length - 1; i++) fireEvent.click(screen.getByRole("button", { name: /next stop/i }));
    fireEvent.click(screen.getByRole("button", { name: "Finish the tour" }));
    expect(screen.getByText(`You got 0 of ${tour.stops.length}.`)).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: new RegExp(`${tour.stamp} stamp, 0 of`) }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Take another tour" }));
    expect(screen.getByRole("region", { name: "Guided tours" })).toBeInTheDocument();
    expect(screen.getByText(`Your passport: 1 of ${TOURS.length} stamps.`)).toBeInTheDocument();
  });

  it("leaves the tour from its close button", () => {
    setup();
    startFirstTour();
    fireEvent.click(screen.getByRole("button", { name: "Leave the tour" }));
    expect(screen.queryByRole("region", { name: `Tour: ${tour.title}` })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Take a guided tour" })).toBeInTheDocument();
  });
});
