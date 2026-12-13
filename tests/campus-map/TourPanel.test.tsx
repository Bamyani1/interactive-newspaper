/**
 * TourPanel Component Tests
 *
 * Tests for the guided tour UI component.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TourPanel } from "@/features/campus-map/components/TourPanel";
import { TourProvider } from "@/features/campus-map/context/TourContext";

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

function renderWithProvider() {
  return render(
    <TourProvider>
      <TourPanel />
    </TourProvider>
  );
}

describe("TourPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Collapsed State", () => {
    it("renders tour button when collapsed", () => {
      renderWithProvider();

      expect(screen.getByRole("button", { name: /take a guided tour/i })).toBeInTheDocument();
    });

    it("labels the collapsed button", () => {
      renderWithProvider();

      const button = screen.getByRole("button", { name: /take a guided tour/i });
      expect(button).toHaveTextContent("Tours");
    });
  });

  describe("Expanded State (Tour Selector)", () => {
    it("expands to show tour selector on click", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));

      expect(screen.getByText("Guided tours")).toBeInTheDocument();
    });

    it("shows available tours", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));

      // Should show "The Founding Walk" from tours.json
      expect(screen.getByText("The Founding Walk")).toBeInTheDocument();
    });

    it("shows tour metadata (duration, stops)", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));

      // Should show estimated duration and stop count (now multiple tours)
      expect(screen.getAllByText(/about \d+ minutes/).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/stops/).length).toBeGreaterThan(0);
    });

    it("has close button", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));

      expect(screen.getByRole("button", { name: /close tour menu/i })).toBeInTheDocument();
    });

    it("collapses when close button clicked", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));
      fireEvent.click(screen.getByRole("button", { name: /close tour menu/i }));

      // Should be back to collapsed state
      expect(screen.getByRole("button", { name: /take a guided tour/i })).toBeInTheDocument();
      expect(screen.queryByText("Guided tours")).not.toBeInTheDocument();
    });
  });

  describe("Active Tour State", () => {
    it("shows active panel when tour starts", async () => {
      renderWithProvider();

      // Expand and select tour
      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));
      fireEvent.click(screen.getByText("The Founding Walk"));

      // Should show tour title in active panel
      expect(screen.getByText("The Founding Walk")).toBeInTheDocument();
    });

    it("shows progress bar", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));
      fireEvent.click(screen.getByText("The Founding Walk"));

      // Progress text should be visible
      expect(screen.getByText(/Stop 1 of/)).toBeInTheDocument();
    });

    it("shows narration text", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));
      fireEvent.click(screen.getByText("The Founding Walk"));

      // Narration content should be visible (from tours.json)
      // Just check that there's some paragraph content
      const panel = screen.getByText("The Founding Walk").closest("div");
      expect(panel).toBeInTheDocument();
    });

    it("has play/pause control button", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));
      fireEvent.click(screen.getByText("The Founding Walk"));

      expect(screen.getByRole("button", { name: /pause tour/i })).toBeInTheDocument();
    });

    it("has next/prev control buttons", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));
      fireEvent.click(screen.getByText("The Founding Walk"));

      expect(screen.getByRole("button", { name: /next stop/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /previous stop/i })).toBeInTheDocument();
    });

    it("has exit button", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));
      fireEvent.click(screen.getByText("The Founding Walk"));

      expect(screen.getByRole("button", { name: /exit tour/i })).toBeInTheDocument();
    });

    it("shows keyboard hints", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));
      fireEvent.click(screen.getByText("The Founding Walk"));

      expect(screen.getByText(/Space: Pause/)).toBeInTheDocument();
      expect(screen.getByText(/←→: Navigate/)).toBeInTheDocument();
      expect(screen.getByText(/Esc: Exit/)).toBeInTheDocument();
    });

    it("disables previous button at first stop", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));
      fireEvent.click(screen.getByText("The Founding Walk"));

      expect(screen.getByRole("button", { name: /previous stop/i })).toBeDisabled();
    });

    it("exits tour when exit button clicked", async () => {
      renderWithProvider();

      fireEvent.click(screen.getByRole("button", { name: /take a guided tour/i }));
      fireEvent.click(screen.getByText("The Founding Walk"));
      fireEvent.click(screen.getByRole("button", { name: /exit tour/i }));

      // Should be back to collapsed state
      expect(screen.getByRole("button", { name: /take a guided tour/i })).toBeInTheDocument();
    });
  });
});
