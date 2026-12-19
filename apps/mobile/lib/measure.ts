import { WAYBACK_ATTRIBUTION, formatCapturedDate, isLeafOffDate, measureShapes, snapDrawPoint, waybackTileUrl, type ImagerySource, type MeasureShape, type SnapKind, type WaybackVersion } from "@crewdesk/shared";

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
  // measureShapes, as the website does: the totals and each area's own size (a lawn area less its cut-outs).
  const t = measureShapes(shapes.filter((s) => s.kind !== "line" && s.points.length >= 3));
  return { net: t.netSqFt, front: t.frontSqFt, back: t.backSqFt, byId: t.byId };
}

/** What a part makes an area: Front and Back are lawn with that zone, Other is lawn, Cut-out is a cut-out. */
export const shapeOfPart = (part: Part): Pick<Drawn, "kind" | "zone"> =>
  part === "cut" ? { kind: "cut", zone: null } : { kind: "turf", zone: part === "front" || part === "back" ? part : null };

/**
 * Where an area's number goes on the map: its middle (the centroid), or, for an L or U shape whose middle falls outside
 * it, the middle of the widest stretch across it at that height, so the number always sits inside its own area.
 */
export function labelSpot(points: Pt[]): Pt {
  const n = points.length;
  if (!n) return [0, 0];
  const o = points[0];
  const c = Math.cos((o[0] * Math.PI) / 180);
  // Flat x (east) and y (north) from the first corner, in degrees of latitude, so the sums keep their precision.
  const xy = points.map((p) => [(p[1] - o[1]) * c, p[0] - o[0]] as const);
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = xy[i]; const [x1, y1] = xy[(i + 1) % n];
    const f = x0 * y1 - x1 * y0;
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  let mx: number, my: number;
  if (Math.abs(a) < 1e-14) { mx = xy.reduce((t, q) => t + q[0], 0) / n; my = xy.reduce((t, q) => t + q[1], 0) / n; }
  else { mx = cx / (3 * a); my = cy / (3 * a); }
  const back = (x: number, y: number): Pt => [o[0] + y, o[1] + x / c];
  let inside = false;
  const cuts: number[] = [];
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = xy[i]; const [xj, yj] = xy[j];
    if (yi > my !== yj > my) {
      const x = xi + ((my - yi) * (xj - xi)) / (yj - yi);
      cuts.push(x);
      if (mx < x) inside = !inside;
    }
  }
  if (inside || cuts.length < 2) return back(mx, my);
  cuts.sort((p, q) => p - q);
  let best = 0;
  for (let k = 2; k + 1 < cuts.length; k += 2) if (cuts[k + 1] - cuts[k] > cuts[best + 1] - cuts[best]) best = k;
  return back((cuts[best] + cuts[best + 1]) / 2, my);
}

const DEG = 111_320;
/** Ground meters to screen points around `o` (north up, so angles on screen are true angles), and back. */
const toPx = (o: Pt, p: Pt, mpp: number) => ({ x: ((p[1] - o[1]) * DEG * Math.cos((o[0] * Math.PI) / 180)) / mpp, y: (-(p[0] - o[0]) * DEG) / mpp });
const fromPx = (o: Pt, q: { x: number; y: number }, mpp: number): Pt => [o[0] - (q.y * mpp) / DEG, o[1] + (q.x * mpp) / (DEG * Math.cos((o[0] * Math.PI) / 180))];

/** How far apart two spots are, in screen points at this zoom. */
export const pointsApart = (a: Pt, b: Pt, mpp: number) => { const q = toPx(a, b, mpp); return Math.hypot(q.x, q.y); };

/**
 * Where the next corner goes with Snap on: the website Measure page's rules (snapDrawPoint), on the screen as it is
 * (`mpp` = ground meters per screen point), in order: onto a corner of another area nearby (or the first corner, which
 * closes the area); the corner that finishes a rectangle; square, straight on or 45° to the last side; and for the
 * first side, due north–south or east–west. Otherwise exactly where it is.
 */
export function snapCorner(at: Pt, points: Pt[], others: Drawn[], mpp: number): { point: Pt; kind: SnapKind | null; closes: boolean } {
  if (!(mpp > 0)) return { point: at, kind: null, closes: false };
  const px = (p: Pt) => toPx(at, p, mpp);
  const n = points.length;
  const vertices = others.flatMap((s) => s.points);
  const r = snapDrawPoint({ x: 0, y: 0 }, {
    last: n ? px(points[n - 1]) : null,
    prev: n >= 2 ? px(points[n - 2]) : null,
    first: n >= 3 ? px(points[0]) : null,
    second: n >= 3 ? px(points[1]) : null,
    vertices: vertices.map(px),
  });
  if (r.kind === "corner" && r.corner) {
    // Landed on a corner: that corner's exact spot (not the round trip through the screen).
    const all: Pt[] = [...vertices, ...(n >= 3 ? [points[0]] : [])];
    const hit = all.find((v) => { const q = px(v); return Math.abs(q.x - r.corner!.x) < 0.01 && Math.abs(q.y - r.corner!.y) < 0.01; });
    if (hit) return { point: [hit[0], hit[1]], kind: "corner", closes: n >= 3 && hit === points[0] };
  }
  return { point: r.kind ? fromPx(at, r.point, mpp) : at, kind: r.kind, closes: false };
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
