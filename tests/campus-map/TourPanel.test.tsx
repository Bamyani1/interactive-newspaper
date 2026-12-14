/**
 * The tour sign, the tour list, and a tour walked one stop at a time.
 */

import { describe, it, expect, vi } from "vitest";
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
  it("opens a list of every tour, with its stops", () => {
    setup();
    expect(screen.queryByRole("region", { name: "Guided tours" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Take a guided tour" }));
    const list = screen.getByRole("region", { name: "Guided tours" });
    for (const t of TOURS)
      expect(within(list).getByRole("button", { name: new RegExp(t.title) })).toHaveTextContent(
        `${t.stops.length} stops`
      );
    fireEvent.click(screen.getByRole("button", { name: "Close the tours" }));
    expect(screen.queryByRole("region", { name: "Guided tours" })).not.toBeInTheDocument();
  });

  it("shows a stop: its place, title and text", () => {
    setup();
    startFirstTour();
    const stop = tour.stops[0];
    expect(screen.getByRole("region", { name: `Tour: ${tour.title}` })).toBeInTheDocument();
    expect(screen.getByText(BUILDING_BY_ID.get(stop.placeId)!.name)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: stop.title })).toBeInTheDocument();
    expect(screen.getByText(stop.text)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Your turn" })).not.toBeInTheDocument();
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

  it("finishes on the last stop and goes back to the list of tours", () => {
    setup();
    startFirstTour();
    for (let i = 0; i < tour.stops.length - 1; i++)
      fireEvent.click(screen.getByRole("button", { name: "Next stop" }));
    expect(screen.getByText(`Stop ${tour.stops.length} of ${tour.stops.length}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Finish the tour" }));
    expect(screen.getByRole("region", { name: "Guided tours" })).toBeInTheDocument();
  });

  it("leaves the tour from its close button", () => {
    setup();
    startFirstTour();
    fireEvent.click(screen.getByRole("button", { name: "Leave the tour" }));
    expect(screen.queryByRole("region", { name: `Tour: ${tour.title}` })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Take a guided tour" })).toBeInTheDocument();
  });
});
