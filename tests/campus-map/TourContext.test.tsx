/**
 * TourContext: a tour taken at the reader's pace.
 */

import { useEffect } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { TourProvider, useTour } from "@/features/campus-map/context/TourContext";
import { TOURS } from "@/features/campus-map/lib/tours";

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

describe("TourContext", () => {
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

  it("ends the tour after the last stop and opens the list of tours", () => {
    setup();
    for (let i = 0; i < tour.stops.length; i++) act(() => api.nextStop());
    expect(screen.getByTestId("tour")).toHaveTextContent("none");
    expect(api.menuOpen).toBe(true);
  });

  it("leaves the tour", () => {
    setup();
    act(() => api.nextStop());
    act(() => api.exitTour());
    expect(screen.getByTestId("tour")).toHaveTextContent("none");
    expect(api.menuOpen).toBe(false);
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
