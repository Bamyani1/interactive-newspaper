/**
 * Where the map's deep-zoom tiles live. Production serves them from R2
 * (`IMAGE_BASE_URL/map/tiles/`, uploaded by `npm run map:tiles:upload`);
 * local dev from `public/map-tiles/` (git-ignored, 182 MB).
 *
 * The descriptors are given inline, so the viewer never fetches a .dzi file:
 * tiles load as plain images, which needs no CORS rule on the bucket.
 */

export interface DeepZoomSource {
  Image: {
    xmlns: string;
    Url: string;
    Format: string;
    Overlap: string;
    TileSize: string;
    Size: { Width: string; Height: string };
  };
}

export interface MapTiles {
  /** The sharpened print */
  restored: DeepZoomSource;
  /** The original scan */
  original: DeepZoomSource;
}

function deepZoom(root: string, name: string, format: string, width: number, height: number) {
  return {
    Image: {
      xmlns: "http://schemas.microsoft.com/deepzoom/2008",
      Url: `${root}/${name}_files/`,
      Format: format,
      Overlap: "1",
      TileSize: "256",
      Size: { Width: String(width), Height: String(height) },
    },
  };
}

/** Tile sources for the given image base URL (none in local dev). */
export function mapTiles(imageBaseUrl: string | undefined): MapTiles {
  const base = imageBaseUrl?.replace(/\/$/, "");
  const root = base ? `${base}/map/tiles` : "/map-tiles";
  return {
    restored: deepZoom(root, "restored", "jpeg", 26888, 18538),
    original: deepZoom(root, "campus-map", "jpg", 15064, 10386),
  };
}
