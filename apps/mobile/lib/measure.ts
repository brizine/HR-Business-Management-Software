import { WAYBACK_ATTRIBUTION, formatCapturedDate, isLeafOffDate, measureTotals, waybackTileUrl, type ImagerySource, type MeasureShape, type WaybackVersion } from "@crewdesk/shared";

/** What's being traced: a front, back or other lawn area, or a cut-out (a bed, the drive, the house). */
export type Part = "front" | "back" | "other" | "cut";
export type Pt = [number, number];
export type Drawn = Pick<MeasureShape, "id" | "kind" | "zone" | "points">;

export const PARTS: { value: Part; label: string; long: string }[] = [
  { value: "front", label: "Front", long: "Front lawn" }, { value: "back", label: "Back", long: "Back lawn" },
  { value: "other", label: "Other", long: "Other lawn" }, { value: "cut", label: "Cut-out", long: "Cut-out" },
];
/** The website's Measure page colors: front blue, back purple, other lawn green, cut-outs red. */
export const COLORS: Record<Part, string> = { front: "#2f81f7", back: "#a371f7", other: "#2ea043", cut: "#f85149" };
export const partOf = (s: Drawn): Part => (s.kind === "cut" ? "cut" : s.zone === "front" ? "front" : s.zone === "back" ? "back" : "other");
export const sqft = (n: number | null | undefined) => `${Math.round(n ?? 0).toLocaleString("en-US")} sq ft`;

/** The totals the way the website's Measure page works them out: lawn areas less cut-outs, and the front and back parts. */
export function totalsOf(shapes: Drawn[]) {
  const t = measureTotals(shapes.filter((s) => s.kind !== "line" && s.points.length >= 3));
  return { net: t.netSqFt, front: t.frontSqFt, back: t.backSqFt };
}

/** An aerial photo to trace on: one of the company's sources (a WMS service or map tiles), an Esri date, or Apple's own. */
export interface Photo {
  key: string;
  label: string;
  detail: string;
  /** "apple": no layer over Apple's satellite map. */
  kind: "wms" | "tiles" | "apple";
  /** For the map: {minX},{minY},{maxX},{maxY} (WMS) or {z}/{x}/{y} (tiles) filled in per tile. */
  template?: string;
  /** Tiles: the closest zoom the server has (closer in, its tiles are enlarged). */
  maxNativeZ?: number;
  leafOff?: boolean;
  isNew?: boolean;
  /** Who the photo is from, shown on the map (their terms ask for it). */
  credit?: string;
}

export const APPLE: Photo = { key: "apple", label: "Apple satellite", detail: "Works anywhere, any zoom · leaves on", kind: "apple" };

/**
 * A photo source from the server as a map layer. WMS images are asked for 256 pixels square, the size the website's
 * Measure page asks for: bigger ones take OKMaps four times the work and come back slower (at the zooms used for
 * measuring, 256 already holds all the 6-inch photo's detail).
 */
export function photoOf(s: ImagerySource): Photo {
  // The website's credit lines can hold a link: just its words here.
  const credit = (s.attribution ?? "").replace(/<[^>]*>/g, "").trim() || undefined;
  const base = { key: s.key, label: s.label, detail: s.detail, leafOff: s.leafOff, isNew: s.isNew, credit };
  if (s.kind === "wms") {
    const q = [
      ["service", "WMS"], ["version", "1.1.1"], ["request", "GetMap"], ["layers", s.layers ?? ""], ["styles", ""], ["srs", "EPSG:3857"], ["format", "image/jpeg"],
    ].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
    return { ...base, kind: "wms", template: `${s.url}${s.url.includes("?") ? "&" : "?"}${q}&width={width}&height={height}&bbox={minX},{minY},{maxX},{maxY}` };
  }
  // Leaflet-style addresses can name a subdomain ({s}); any one of them serves the same tiles.
  return { ...base, kind: "tiles", template: s.url.replace("{s}", "a"), maxNativeZ: s.maxNativeZoom ?? 19 };
}

/** One of Esri's older photos (Find more photo dates). */
export function waybackPhoto(v: WaybackVersion): Photo {
  const when = v.captured ? formatCapturedDate(v.captured) : `version of ${formatCapturedDate(v.release.releaseDate)}`;
  const res = v.resolution ? ` · ${Math.round(v.resolution * 39.37)}-inch` : "";
  return {
    key: `wb-${v.release.num}`, kind: "tiles", label: `Esri photo ${when}`, detail: `${v.provider ?? "Esri"}${res}${isLeafOffDate(v.captured) ? " · winter" : ""}`,
    template: waybackTileUrl(v.release.num), maxNativeZ: 19, leafOff: isLeafOffDate(v.captured), credit: WAYBACK_ATTRIBUTION,
  };
}

/** The map's zoom level from how much of the world is across it (saved with a measurement, as the website does). */
export const zoomOf = (longitudeDelta: number) => Math.min(23, Math.max(1, Math.round(Math.log2(360 / Math.max(longitudeDelta, 1e-9)))));
