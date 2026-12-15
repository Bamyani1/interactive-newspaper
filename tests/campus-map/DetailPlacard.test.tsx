/**
 * DetailPlacard Component Tests
 *
 * Tests for the building info slide-in panel.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/image", () => ({
  __esModule: true,
  default: (props: React.ImgHTMLAttributes<HTMLImageElement> & { fill?: boolean; sizes?: string }) => {
    const { alt, src, fill: _fill, sizes: _sizes, ...rest } = props;
    void _fill;
    void _sizes;
    // eslint-disable-next-line @next/next/no-img-element
    return <img alt={alt ?? ""} src={String(src)} {...rest} />;
  },
}));
import { render, screen, fireEvent } from "@testing-library/react";
import { DetailPlacard, askQuestion } from "@/features/campus-map/components/DetailPlacard/DetailPlacard";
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
    // A keyboard reader picks a building: the card takes the focus, and on
    // closing gives it back to the building instead of dropping it.
    it("takes the focus on opening and returns it on closing", () => {
      const building = document.createElementNS("http://www.w3.org/2000/svg", "g");
      building.setAttribute("tabindex", "0");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.appendChild(building);
      document.body.appendChild(svg);
      building.focus();

      const { rerender } = render(
        <DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} />
      );
      expect(screen.getByRole("button", { name: /close detail view/i })).toHaveFocus();

      rerender(<DetailPlacard location={mockLocation} isOpen={false} onClose={mockOnClose} />);
      expect(building).toHaveFocus();
      svg.remove();
    });

    it("leaves the focus alone if the reader has moved it", () => {
      const opener = document.body.appendChild(document.createElement("button"));
      const elsewhere = document.body.appendChild(document.createElement("button"));
      opener.focus();

      const { rerender } = render(
        <DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} />
      );
      elsewhere.focus();
      rerender(<DetailPlacard location={mockLocation} isOpen={false} onClose={mockOnClose} />);
      expect(elsewhere).toHaveFocus();
      opener.remove();
      elsewhere.remove();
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

  describe("More from the archive", () => {
    const shot = (n: number, year: string) => ({
      articleId: `${year}-01-01-${n}`,
      editionDate: `${year}-01-01`,
      headline: `Story ${n}`,
      src: `https://example.test/${n}.webp`,
      caption: `Photo ${n}`,
    });

    it("lists every other photo by year, without repeating the lead, and opens its story", () => {
      const onOpenStory = vi.fn();
      const photos = [shot(1, "1950"), shot(2, "1960"), shot(3, "1988")];
      render(
        <DetailPlacard
          location={mockLocation}
          isOpen={true}
          onClose={mockOnClose}
          photo={photos[1]}
          photos={photos}
          onOpenStory={onOpenStory}
        />
      );
      const strip = screen.getByRole("region", { name: /in the paper.s photos/i });
      expect(strip).toHaveTextContent("1950");
      expect(strip).toHaveTextContent("1988");
      expect(strip).not.toHaveTextContent("1960");
      fireEvent.click(screen.getByRole("button", { name: /Photo 3/ }));
      expect(onOpenStory).toHaveBeenCalledWith(photos[2]);
    });

    it("links to Ask with a question about the place", () => {
      const onAsk = vi.fn();
      render(<DetailPlacard location={mockLocation} isOpen={true} onClose={mockOnClose} onAsk={onAsk} />);
      const link = screen.getByRole("link", { name: "Ask the archive about Elliott" });
      expect(link).toHaveAttribute(
        "href",
        `/ask?q=${encodeURIComponent(askQuestion("Elliott Hall"))}`
      );
      link.addEventListener("click", (e) => e.preventDefault()); // jsdom can't navigate
      fireEvent.click(link);
      expect(onAsk).toHaveBeenCalledWith("elliott-hall");
    });

    it("cites its sources: a Transcript story opens in the reader, a web page in a new tab", () => {
      const onOpenStory = vi.fn();
      const story = { articleId: "1980-10-09-19", editionDate: "1980-10-09", headline: "Landmarks" };
      render(
        <DetailPlacard
          location={{
            ...mockLocation,
            yearGone: 1978,
            note: "The map's lettering says 1837.",
            sources: [
              { label: "The Transcript, Oct 9, 1980", story },
              { label: "OWU historic sites", href: "https://www.owu.edu/x" },
            ],
          }}
          isOpen={true}
          onClose={mockOnClose}
          onOpenStory={onOpenStory}
        />
      );
      expect(screen.getByText("Torn down 1978")).toBeInTheDocument();
      expect(screen.getByText("The map's lettering says 1837.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "The Transcript, Oct 9, 1980" }));
      expect(onOpenStory).toHaveBeenCalledWith(story);
      expect(screen.getByRole("link", { name: "OWU historic sites" })).toHaveAttribute("target", "_blank");
    });

    it("shows the year slider's year: how often the paper named the place, and those stories", () => {
      const onOpenStory = vi.fn();
      const s = { articleId: "1980-04-24-3", editionDate: "1980-04-24", headline: "Chapel re-opens" };
      const { rerender } = render(
        <DetailPlacard
          location={mockLocation}
          isOpen={true}
          onClose={mockOnClose}
          yearFocus={{ year: "1980", n: 34, stories: [s] }}
          onOpenStory={onOpenStory}
        />
      );
      expect(screen.getByRole("heading", { name: "In 1980" })).toBeInTheDocument();
      expect(screen.getByText("Named in 34 stories that year.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /chapel re-opens/i }));
      expect(onOpenStory).toHaveBeenCalledWith(s);
      rerender(
        <DetailPlacard
          location={mockLocation}
          isOpen={true}
          onClose={mockOnClose}
          yearFocus={{ year: "1951", n: 0, stories: [] }}
        />
      );
      expect(screen.getByText(/don.t name it/)).toBeInTheDocument();
    });
  });
});
