/**
 * DetailPlacard Component Tests
 *
 * Tests for the building info slide-in panel.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DetailPlacard } from "@/features/campus-map/components/DetailPlacard";
import type { LocationDetails } from "@/features/campus-map/components/DetailPlacard";

const mockLocation: LocationDetails = {
  id: "elliott-hall",
  name: "Elliott Hall",
  shortName: "Elliott",
  yearBuilt: 1908,
  shortDescription: "A beautiful historic building",
  longDescription:
    "Elliott Hall is one of the oldest buildings on campus, known for its stunning architecture and rich history.",
  tags: ["Historic", "Academic"],
};

const mockLocationWithAcquired: LocationDetails = {
  id: "gray-chapel",
  name: "Gray Chapel",
  yearBuilt: 1850,
  yearAcquired: 1856,
  shortDescription: "Historic chapel",
  longDescription: "A beautiful chapel in the heart of campus.",
  tags: ["Historic", "Religious"],
};

describe("DetailPlacard", () => {
  const mockOnClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Closed State", () => {
    it("does not show content when closed", () => {
      render(<DetailPlacard location={mockLocation} isOpen={false} onClose={mockOnClose} />);

      // Backdrop should exist but placard should be off-screen
      const backdrop = document.querySelector('[class*="backdrop"]');
      expect(backdrop).toBeInTheDocument();
    });
  });

  describe("Open State", () => {
    it("displays location name", () => {
      render(<DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} />);

      expect(screen.getByText("Elliott Hall")).toBeInTheDocument();
    });

    it("displays year built", () => {
      render(<DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} />);

      expect(screen.getByText(/1908/)).toBeInTheDocument();
    });

    it("displays year acquired when no year built", () => {
      render(
        <DetailPlacard location={mockLocationWithAcquired} isOpen={true} onClose={mockOnClose} />
      );

      expect(screen.getByText(/Acquired 1856/)).toBeInTheDocument();
    });

    it("displays short description", () => {
      render(<DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} />);

      expect(screen.getByText("A beautiful historic building")).toBeInTheDocument();
    });

    it("displays long description", () => {
      render(<DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} />);

      expect(screen.getByText(/Elliott Hall is one of the oldest/)).toBeInTheDocument();
    });

    it("displays tags", () => {
      render(<DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} />);

      expect(screen.getByText("Historic")).toBeInTheDocument();
      expect(screen.getByText("Academic")).toBeInTheDocument();
    });

    it("has close button", () => {
      render(<DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} />);

      expect(screen.getByRole("button", { name: /close/i })).toBeInTheDocument();
    });
  });

  describe("Interactions", () => {
    it("calls onClose when close button clicked", async () => {
      render(<DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} />);

      fireEvent.click(screen.getByRole("button", { name: /close/i }));

      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });

    it("calls onClose when Escape key pressed", () => {
      render(<DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} />);

      fireEvent.keyDown(document, { key: "Escape" });

      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });

    it("does not call onClose on Escape when closed", () => {
      render(<DetailPlacard location={mockLocation} isOpen={false} onClose={mockOnClose} />);

      fireEvent.keyDown(document, { key: "Escape" });

      expect(mockOnClose).not.toHaveBeenCalled();
    });

    it("calls onClose when backdrop clicked", async () => {
      const { container } = render(
        <DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} />
      );

      // Click on backdrop (the outer container)
      const backdrop = container.querySelector('[class*="backdrop"]');
      if (backdrop) {
        fireEvent.click(backdrop);
        expect(mockOnClose).toHaveBeenCalled();
      }
    });
  });

  describe("Null Location", () => {
    it("does not render content when location is null", () => {
      render(<DetailPlacard location={null} isOpen={true} onClose={mockOnClose} />);

      // Should not contain any location text
      expect(screen.queryByText("Elliott Hall")).not.toBeInTheDocument();
    });
  });

  describe("Transcript stories", () => {
    const stories = [
      {
        articleId: "1960-01-13-3",
        editionDate: "1960-01-13",
        headline: "Organ rebuilt in Gray Chapel",
        kind: "about" as const,
        reason: "The chapel's organ is rebuilt for its fiftieth year.",
      },
    ];

    it("lists the stories with date and reason, and opens one on click", () => {
      const onOpenStory = vi.fn();
      render(
        <DetailPlacard
          location={mockLocation}
          isOpen={true}
          onClose={mockOnClose}
          stories={stories}
          onOpenStory={onOpenStory}
        />
      );
      expect(screen.getByRole("heading", { name: /from the transcript/i })).toBeInTheDocument();
      expect(screen.getByText("Jan 13, 1960")).toBeInTheDocument();
      expect(screen.getByText(/rebuilt for its fiftieth year/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /organ rebuilt in gray chapel/i }));
      expect(onOpenStory).toHaveBeenCalledWith(stories[0]);
    });

    it("shows the building photo with its caption and date, and opens its story", () => {
      const onOpenStory = vi.fn();
      const photo = {
        articleId: "1988-08-24-1",
        editionDate: "1988-08-24",
        headline: "NC 5: Sports World",
        src: "https://example.test/gray.webp",
        caption: "Gray Chapel from the south lawn",
      };
      render(
        <DetailPlacard
          location={mockLocation}
          isOpen={true}
          onClose={mockOnClose}
          photo={photo}
          onOpenStory={onOpenStory}
        />
      );
      expect(screen.getByRole("img", { name: photo.caption })).toHaveAttribute("src", photo.src);
      expect(screen.getByText(/The Transcript, Aug 24, 1988/)).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", { name: /open the story with this photo: nc 5/i })
      );
      expect(onOpenStory).toHaveBeenCalledWith(photo);
    });

    it("shows no photo when the building has none", () => {
      render(
        <DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} photo={null} />
      );
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
    });

    it("shows no story section for a building without stories", () => {
      render(<DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} />);
      expect(
        screen.queryByRole("heading", { name: /from the transcript/i })
      ).not.toBeInTheDocument();
    });
  });
});
