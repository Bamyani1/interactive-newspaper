/**
 * TourContext: a tour taken at the reader's pace, with a game per stop,
 * a score and a passport.
 */

import { useEffect } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { TourProvider, useTour } from "@/features/campus-map/context/TourContext";
import { TOURS, type Game } from "@/features/campus-map/lib/tours";

vi.mock("gsap", () => ({ gsap: { to: vi.fn(() => ({ kill: vi.fn() })) } }));
vi.mock("@vercel/analytics", () => ({ track: vi.fn() }));

const tour = TOURS[0];

let api: ReturnType<typeof useTour>;
function Probe() {
  const value = useTour();
  useEffect(() => {
    api = value;
  });
  return (
    <div>
      <div data-testid="tour">{value.activeTour?.id ?? "none"}</div>
      <div data-testid="stop">{value.currentStopIndex}</div>
      <div data-testid="score">{value.score}</div>
      <div data-testid="finished">{String(value.finished)}</div>
    </div>
  );
}

function setup() {
  render(
    <TourProvider>
      <Probe />
    </TourProvider>
  );
  act(() => api.startTour(tour.id));
}

/** A right answer, and a wrong one, for a stop's game */
function answers(g: Game): { right: () => void; wrong: () => void } {
  if (g.type === "spot") {
    const { x, y, r } = g.target;
    return { right: () => api.tap(x, y), wrong: () => api.tap(x + r * 3, y) };
  }
  if (g.type === "truefalse") return { right: () => api.answer(g.answer), wrong: () => api.answer(!g.answer) };
  if (g.type === "year") {
    const other = g.options.find((o) => o !== g.answer)!;
    return { right: () => api.answer(g.answer), wrong: () => api.answer(other) };
  }
  return { right: () => api.answer(g.answer), wrong: () => api.answer((g.answer + 1) % g.options.length) };
}

describe("TourContext", () => {
  beforeEach(() => localStorage.clear());

  it("starts with no tour", () => {
    render(
      <TourProvider>
        <Probe />
      </TourProvider>
    );
    expect(screen.getByTestId("tour")).toHaveTextContent("none");
    expect(api.tours.length).toBeGreaterThan(0);
  });

  it("starts a tour at its first stop and closes the menu", () => {
    render(
      <TourProvider>
        <Probe />
      </TourProvider>
    );
    act(() => api.setMenuOpen(true));
    act(() => api.startTour(tour.id));
    expect(screen.getByTestId("tour")).toHaveTextContent(tour.id);
    expect(screen.getByTestId("stop")).toHaveTextContent("0");
    expect(api.menuOpen).toBe(false);
  });

  it("moves between stops at the reader's pace, never past the ends", () => {
    setup();
    act(() => api.prevStop());
    expect(screen.getByTestId("stop")).toHaveTextContent("0");
    act(() => api.nextStop());
    expect(screen.getByTestId("stop")).toHaveTextContent("1");
    act(() => api.goToStop(99));
    expect(screen.getByTestId("stop")).toHaveTextContent(String(tour.stops.length - 1));
  });

  it("scores a right answer once, and takes no second answer", () => {
    setup();
    const a = answers(tour.stops[0].game);
    act(() => a.right());
    expect(screen.getByTestId("score")).toHaveTextContent("1");
    if (tour.stops[0].game.type !== "spot") {
      act(() => a.wrong());
      expect(api.results[0].correct).toBe(true);
    }
  });

  it("gives a spot-it game three taps, then stops taking them", () => {
    setup();
    const i = tour.stops.findIndex((s) => s.game.type === "spot");
    if (i < 0) return;
    act(() => api.goToStop(i));
    const a = answers(tour.stops[i].game);
    act(() => a.wrong());
    act(() => a.wrong());
    act(() => a.wrong());
    act(() => a.right());
    expect(api.results[i].taps).toHaveLength(3);
    expect(api.results[i].correct).toBe(false);
  });

  it("stamps the passport at the end and remembers the best score", () => {
    setup();
    act(() => answers(tour.stops[0].game).right());
    for (let i = 0; i < tour.stops.length; i++) act(() => api.nextStop());
    expect(screen.getByTestId("finished")).toHaveTextContent("true");
    expect(api.passport[tour.id]).toMatchObject({ score: 1, of: tour.stops.length });
    expect(JSON.parse(localStorage.getItem("campus-map-passport")!)[tour.id].score).toBe(1);
  });

  it("leaves the tour and clears its answers", () => {
    setup();
    act(() => answers(tour.stops[0].game).right());
    act(() => api.exitTour());
    expect(screen.getByTestId("tour")).toHaveTextContent("none");
    expect(screen.getByTestId("score")).toHaveTextContent("0");
  });

  it("steps with the arrow keys and leaves with Escape", () => {
    setup();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByTestId("stop")).toHaveTextContent("1");
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByTestId("stop")).toHaveTextContent("0");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("tour")).toHaveTextContent("none");
  });
});

describe("useTour", () => {
  it("needs a TourProvider", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow("useTour must be used within a TourProvider");
    spy.mockRestore();
  });
});
