/**
 * TourContext Unit Tests
 *
 * Tests for guided tour state management, navigation, and animations.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TourProvider, useTour } from "@/features/campus-map/context/TourContext";
import { ReactNode } from "react";

// Mock GSAP
vi.mock("gsap", () => ({
  gsap: {
    to: vi.fn(() => ({
      kill: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
    })),
  },
}));

// Mock OpenSeadragon viewport
const mockViewport = {
  getCenter: vi.fn(() => ({ x: 0.5, y: 0.5 })),
  getZoom: vi.fn(() => 1),
  panTo: vi.fn(),
  zoomTo: vi.fn(),
  goHome: vi.fn(),
};

const mockViewer = {
  viewport: mockViewport,
};

// Test component that exposes tour context
function TestConsumer() {
  const tour = useTour();

  return (
    <div>
      <button onClick={() => tour.startTour("founding-walk")}>Start Tour</button>
      <button onClick={() => tour.nextStop()}>Next</button>
      <button onClick={() => tour.prevStop()}>Prev</button>
      <button onClick={() => tour.pauseTour()}>Pause</button>
      <button onClick={() => tour.resumeTour()}>Resume</button>
      <button onClick={() => tour.exitTour()}>Exit</button>
      <button onClick={() => tour.setViewer(mockViewer as unknown as Parameters<typeof tour.setViewer>[0])}>Set Viewer</button>

      <div data-testid="tour-status">{tour.activeTour ? "Active" : "Inactive"}</div>
      <div data-testid="current-stop">{tour.currentStopIndex}</div>
      <div data-testid="is-playing">{tour.isPlaying ? "Playing" : "Not Playing"}</div>
      <div data-testid="is-paused">{tour.isPaused ? "Paused" : "Not Paused"}</div>
      <div data-testid="tours-count">{tour.tours.length}</div>
    </div>
  );
}

function renderWithProvider(ui: ReactNode) {
  return render(<TourProvider>{ui}</TourProvider>);
}

describe("TourContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Initial State", () => {
    it("provides tours data from JSON", () => {
      renderWithProvider(<TestConsumer />);

      const toursCount = screen.getByTestId("tours-count");
      expect(parseInt(toursCount.textContent || "0")).toBeGreaterThan(0);
    });

    it("starts with no active tour", () => {
      renderWithProvider(<TestConsumer />);

      expect(screen.getByTestId("tour-status")).toHaveTextContent("Inactive");
      expect(screen.getByTestId("is-playing")).toHaveTextContent("Not Playing");
    });

    it("starts at stop index 0", () => {
      renderWithProvider(<TestConsumer />);

      expect(screen.getByTestId("current-stop")).toHaveTextContent("0");
    });
  });

  describe("Starting Tour", () => {
    it("activates tour when startTour is called", () => {
      renderWithProvider(<TestConsumer />);

      fireEvent.click(screen.getByText("Start Tour"));

      expect(screen.getByTestId("tour-status")).toHaveTextContent("Active");
      expect(screen.getByTestId("is-playing")).toHaveTextContent("Playing");
    });

    it("resets to stop 0 when starting new tour", () => {
      renderWithProvider(<TestConsumer />);

      fireEvent.click(screen.getByText("Start Tour"));

      expect(screen.getByTestId("current-stop")).toHaveTextContent("0");
    });
  });

  describe("Navigation", () => {
    it("advances to next stop", () => {
      renderWithProvider(<TestConsumer />);

      fireEvent.click(screen.getByText("Start Tour"));
      fireEvent.click(screen.getByText("Next"));

      expect(screen.getByTestId("current-stop")).toHaveTextContent("1");
    });

    it("goes back to previous stop", () => {
      renderWithProvider(<TestConsumer />);

      fireEvent.click(screen.getByText("Start Tour"));
      fireEvent.click(screen.getByText("Next"));
      fireEvent.click(screen.getByText("Prev"));

      expect(screen.getByTestId("current-stop")).toHaveTextContent("0");
    });

    it("does not go below stop 0", () => {
      renderWithProvider(<TestConsumer />);

      fireEvent.click(screen.getByText("Start Tour"));
      fireEvent.click(screen.getByText("Prev"));

      expect(screen.getByTestId("current-stop")).toHaveTextContent("0");
    });
  });

  describe("Pause/Resume", () => {
    it("pauses the tour", () => {
      renderWithProvider(<TestConsumer />);

      fireEvent.click(screen.getByText("Start Tour"));
      fireEvent.click(screen.getByText("Pause"));

      expect(screen.getByTestId("is-paused")).toHaveTextContent("Paused");
    });

    it("resumes the tour", () => {
      renderWithProvider(<TestConsumer />);

      fireEvent.click(screen.getByText("Start Tour"));
      fireEvent.click(screen.getByText("Pause"));
      fireEvent.click(screen.getByText("Resume"));

      expect(screen.getByTestId("is-paused")).toHaveTextContent("Not Paused");
    });
  });

  describe("Exit Tour", () => {
    it("deactivates tour on exit", () => {
      renderWithProvider(<TestConsumer />);

      fireEvent.click(screen.getByText("Start Tour"));
      fireEvent.click(screen.getByText("Exit"));

      expect(screen.getByTestId("tour-status")).toHaveTextContent("Inactive");
      expect(screen.getByTestId("is-playing")).toHaveTextContent("Not Playing");
    });

    it("resets stop index on exit", () => {
      renderWithProvider(<TestConsumer />);

      fireEvent.click(screen.getByText("Start Tour"));
      fireEvent.click(screen.getByText("Next"));
      fireEvent.click(screen.getByText("Exit"));

      expect(screen.getByTestId("current-stop")).toHaveTextContent("0");
    });
  });

  describe("Viewer Integration", () => {
    it("accepts viewer instance via setViewer", () => {
      renderWithProvider(<TestConsumer />);

      // Should not throw
      fireEvent.click(screen.getByText("Set Viewer"));
    });
  });
});

describe("useTour Hook", () => {
  it("throws error when used outside provider", () => {
    // Suppress console.error for this test
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => {
      render(<TestConsumer />);
    }).toThrow("useTour must be used within a TourProvider");

    spy.mockRestore();
  });
});
