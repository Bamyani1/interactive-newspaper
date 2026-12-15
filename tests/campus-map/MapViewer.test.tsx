import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import MapViewer, { MapViewerHandle } from "@/features/campus-map/components/MapViewer/MapViewer";
import { MAP } from "@/features/campus-map/lib/constants";
import { mapTiles } from "@/features/campus-map/lib/tiles";
import React from "react";

const tiles = mapTiles().restored;

// Create hoisted mocks
const { mockViewport, mockViewer, OpenSeadragonMock, PointMock } = vi.hoisted(() => {
  const viewport = {
    zoomBy: vi.fn(),
    panBy: vi.fn(),
    goHome: vi.fn(),
    panTo: vi.fn(),
    getCenter: vi.fn().mockReturnValue({ x: 0.5, y: 0.3 }),
    getZoom: vi.fn().mockReturnValue(1),
    getHomeZoom: vi.fn().mockReturnValue(1),
    getMaxZoom: vi.fn().mockReturnValue(10),
    getBounds: vi.fn().mockReturnValue({ x: 0, y: 0, width: 1, height: 0.6 }),
    fitBounds: vi.fn(),
  };

  const viewer = {
    addHandler: vi.fn(),
    destroy: vi.fn(),
    viewport: viewport,
    world: {
      addHandler: vi.fn(),
      getItemCount: vi.fn(() => 1),
      getItemAt: vi.fn(),
      getHomeBounds: () => ({ x: 0, y: 0, width: 1, height: 0.69, getTopLeft: () => ({ x: 0, y: 0 }) }),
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

/** The handler the viewer (or its world) registered for an event */
function handlerFor(target: { addHandler: ReturnType<typeof vi.fn> }, name: string) {
  const call = target.addHandler.mock.calls.find(([event]) => event === name);
  if (!call) throw new Error(`no ${name} handler`);
  return call[1] as (event?: unknown) => void;
}

/** A layer as OSD hands it over, with its private coverage record */
function fakeItem(exists: (level: number, x: number, y: number) => boolean) {
  const handlers: Record<string, () => void> = {};
  const item = {
    loaded: false,
    source: { tileExists: exists },
    _setCoverage: vi.fn(),
    getFullyLoaded: () => item.loaded,
    addHandler: (name: string, fn: () => void) => {
      handlers[name] = fn;
    },
    removeHandler: vi.fn(),
    finish() {
      item.loaded = true;
      handlers["fully-loaded-change"]?.();
    },
  };
  return item;
}

describe("MapViewer loading", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // what opening touches: the zoom spring and the desk's placing
    Object.assign(mockViewport, {
      zoomSpring: {},
      getHomeZoom: () => 1,
      pixelFromPoint: () => ({ x: 0, y: 0 }),
      deltaPixelsFromPoints: () => ({ x: 1, y: 0 }),
    });
  });

  it("counts a tile its layer never fetches as covered", () => {
    render(<MapViewer tileSources={tiles} />);
    const item = fakeItem((level, x) => x !== 3);
    const original = item._setCoverage;
    handlerFor(mockViewer.world, "add-item")({ item });

    item._setCoverage({}, 12, 3, 0, false);
    expect(original).toHaveBeenLastCalledWith({}, 12, 3, 0, true);
    item._setCoverage({}, 12, 4, 0, false);
    expect(original).toHaveBeenLastCalledWith({}, 12, 4, 0, false);
  });

  it("says once when every layer's first view is in", () => {
    const onLoaded = vi.fn();
    render(<MapViewer tileSources={tiles} onLoaded={onLoaded} />);
    const layers = [fakeItem(() => true), fakeItem(() => true)];
    mockViewer.world.getItemCount.mockReturnValue(2);
    mockViewer.world.getItemAt.mockImplementation((i: number) => layers[i]);
    act(() => handlerFor(mockViewer, "open")());

    act(() => layers[0].finish());
    expect(onLoaded).not.toHaveBeenCalled();
    act(() => layers[1].finish());
    expect(onLoaded).toHaveBeenCalledTimes(1);
    act(() => layers[0].finish());
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  it("tries a failed tile again, waiting longer each time", () => {
    vi.useFakeTimers();
    try {
      render(<MapViewer tileSources={tiles} />);
      const failed = handlerFor(mockViewer, "tile-load-failed");
      const tile = { exists: false };
      const tiledImage = { _needsUpdate: false };

      failed({ tile, tiledImage });
      vi.advanceTimersByTime(999);
      expect(tile.exists).toBe(false);
      vi.advanceTimersByTime(1);
      expect(tile.exists).toBe(true);
      expect(tiledImage._needsUpdate).toBe(true);

      // then two, four and eight seconds; a fifth failure is left alone
      for (const wait of [2000, 4000, 8000]) {
        tile.exists = false;
        failed({ tile, tiledImage });
        vi.advanceTimersByTime(wait - 1);
        expect(tile.exists).toBe(false);
        vi.advanceTimersByTime(1);
        expect(tile.exists).toBe(true);
      }
      tile.exists = false;
      failed({ tile, tiledImage });
      vi.advanceTimersByTime(60_000);
      expect(tile.exists).toBe(false);

      // until the reader moves the map: then it gets another round
      tiledImage._needsUpdate = false;
      for (const [event, handler] of mockViewer.addHandler.mock.calls) {
        if (event === "animation-finish") handler();
      }
      expect(tile.exists).toBe(true);
      expect(tiledImage._needsUpdate).toBe(true);
      tile.exists = false;
      failed({ tile, tiledImage });
      vi.advanceTimersByTime(1000);
      expect(tile.exists).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("mapTiles", () => {
  it("serves the tiles from the site's own address", () => {
    expect(mapTiles().restored.Image.Url).toBe("/map-tiles/restored_files/");
    expect(mapTiles().restored.Image.Size).toEqual({ Width: "26888", Height: "18538" });
  });
});
