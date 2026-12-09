import type { MeasureShape } from "./measure";

/**
 * Cropping a saved Property Measure's picture to the measured area with a little room around it, as shown on the
 * property's page. The picture's box takes the area's own shape (narrower for a long, thin yard, shorter for a wide
 * one), within the height and width limits below, and the photo is zoomed to fill it.
 */

/** Room left around the measured area on each side, as a share of its longer side. */
export const CROP_MARGIN = 0.08;
/** The cropped picture's height stays between these (px). */
export const CROP_HEIGHT = { min: 160, max: 440 } as const;
/** It is never narrower than this (px), so the photo's credit line has room. */
export const CROP_MIN_WIDTH = 240;

/** North-south distance as a web map draws it (Web Mercator, in degrees), so a width and a height compare. */
const mercY = (lat: number) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI;
const latOfMercY = (y: number) => (Math.atan(Math.exp((y * Math.PI) / 180)) * 360) / Math.PI - 90;

export type MeasureCrop = { south: number; west: number; north: number; east: number; /** Width over height, as drawn. */ aspect: number };

/** The measured area with the margin around it. Null when there is nothing traced to crop to. */
export function cropOf(shapes: Pick<MeasureShape, "points">[] | null | undefined): MeasureCrop | null {
  const pts = (shapes ?? []).flatMap((s) => s.points);
  if (pts.length < 2) return null;
  const lats = pts.map((p) => p[0]), lngs = pts.map((p) => p[1]);
  const x0 = Math.min(...lngs), x1 = Math.max(...lngs), y0 = mercY(Math.min(...lats)), y1 = mercY(Math.max(...lats));
  if (!(x1 - x0 > 0) && !(y1 - y0 > 0)) return null;
  const pad = Math.max(x1 - x0, y1 - y0) * CROP_MARGIN;
  const w = x1 - x0 + 2 * pad, h = y1 - y0 + 2 * pad;
  return { south: latOfMercY(y0 - pad), north: latOfMercY(y1 + pad), west: x0 - pad, east: x1 + pad, aspect: w / h };
}

/** The picture's size (px) in a space `avail` px wide: the area's shape, kept within the limits. */
export function cropSize(aspect: number, avail: number) {
  const height = Math.min(CROP_HEIGHT.max, Math.max(CROP_HEIGHT.min, avail / aspect));
  const width = Math.min(avail, Math.max(CROP_MIN_WIDTH, height * aspect));
  return { width: Math.round(width), height: Math.round(Math.min(height, Math.max(CROP_HEIGHT.min, width / aspect))) };
}
