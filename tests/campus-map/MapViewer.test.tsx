import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import MapViewer, { MapViewerHandle } from "@/features/campus-map/components/MapViewer/MapViewer";
import { MAP } from "@/features/campus-map/lib/constants";
import { mapTiles } from "@/features/campus-map/lib/tiles";
import React from "react";

const tiles = mapTiles(undefined).restored;

// Create hoisted mocks
const { mockViewport, OpenSeadragonMock, PointMock } = vi.hoisted(() => {
  const viewport = {
    zoomBy: vi.fn(),
    panBy: vi.fn(),
    goHome: vi.fn(),
    panTo: vi.fn(),
    getCenter: vi.fn().mockReturnValue({ x: 0.5, y: 0.3 }),
    getZoom: vi.fn().mockReturnValue(1),
    getMaxZoom: vi.fn().mockReturnValue(10),
    getBounds: vi.fn().mockReturnValue({ x: 0, y: 0, width: 1, height: 0.6 }),
    fitBounds: vi.fn(),
  };

  const viewer = {
    addHandler: vi.fn(),
    destroy: vi.fn(),
    viewport: viewport,
    world: {
      getItemCount: () => 1,
      getHomeBounds: () => ({ x: 0, y: 0, width: 1, height: 0.69 }),
    },
  };

  // MUST use function() not () => {} to support 'new'
  const PointMock = vi.fn(function (x, y) {
    return { x, y };
  });

  const OpenSeadragonMock = vi.fn(() => viewer);
  // Attach Point to the mock function
  // @ts-expect-error - Attach Point to the mock function
  OpenSeadragonMock.Point = PointMock;
  // @ts-expect-error - Attach Rect to the mock function
  OpenSeadragonMock.Rect = vi.fn(function (x, y, width, height) {
    return { x, y, width, height };
  });

  return {
    mockViewport: viewport,
    mockViewer: viewer,
    OpenSeadragonMock,
    PointMock,
  };
});

// Mock the module
vi.mock("openseadragon", () => {
  return {
    default: OpenSeadragonMock,
    Point: PointMock,
  };
});

describe("MapViewer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders without crashing", () => {
    render(<MapViewer tileSources={tiles} />);
    const container = screen.getByRole("application");
    expect(container).toBeInTheDocument();
  });

  it("initializes OpenSeadragon with correct config", () => {
    render(<MapViewer tileSources={tiles} />);

    expect(OpenSeadragonMock).toHaveBeenCalledWith(
      expect.objectContaining({
        tileSources: tiles,
        maxZoomPixelRatio: MAP.maxZoomPixelRatio,
        showNavigationControl: false,
      })
    );
  });

  it("handles keyboard events (Zoom In)", () => {
    const { getByRole } = render(<MapViewer tileSources={tiles} enableKeyboard={true} />);
    const container = getByRole("application");

    fireEvent.keyDown(container, { key: "+" });
    expect(mockViewport.fitBounds).toHaveBeenCalledWith(
      expect.objectContaining({ width: expect.closeTo(1 / 1.2), height: expect.closeTo(0.5) })
    );
  });

  it("handles keyboard events (Pan)", () => {
    const { getByRole } = render(<MapViewer tileSources={tiles} enableKeyboard={true} />);
    const container = getByRole("application");

    fireEvent.keyDown(container, { key: "ArrowRight" });

    // Check if Point was instantiated with panAmount = 0.1
    expect(PointMock).toHaveBeenCalledWith(0.1, 0);
    expect(mockViewport.panBy).toHaveBeenCalled();
  });

  it("exposes imperative controls", () => {
    const ref = React.createRef<MapViewerHandle>();
    render(<MapViewer tileSources={tiles} ref={ref} />);

    // Call exposed methods
    ref.current?.zoomIn();
    expect(mockViewport.fitBounds).toHaveBeenCalledWith(
      expect.objectContaining({ width: expect.closeTo(1 / 1.5) })
    );

    ref.current?.goHome();
    expect(mockViewport.goHome).toHaveBeenCalled();
  });

  it("does not respond to keyboard when disabled", () => {
    const { getByRole } = render(<MapViewer tileSources={tiles} enableKeyboard={false} />);
    const container = getByRole("application");

    fireEvent.keyDown(container, { key: "+" });
    expect(mockViewport.fitBounds).not.toHaveBeenCalled();
  });
});

describe("mapTiles", () => {
  it("serves local tiles without an image base URL", () => {
    expect(mapTiles(undefined).restored.Image.Url).toBe("/map-tiles/restored_files/");
  });

  it("serves R2 tiles under map/tiles/ with one", () => {
    const tiles = mapTiles("https://pub-x.r2.dev/");
    expect(tiles.restored.Image.Url).toBe("https://pub-x.r2.dev/map/tiles/restored_files/");
    expect(tiles.restored.Image.Size).toEqual({ Width: "26888", Height: "18538" });
  });
});
