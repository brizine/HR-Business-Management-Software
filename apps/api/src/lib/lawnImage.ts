import { deflateSync } from "node:zlib";
import type { ImagerySource, MeasureShape } from "@crewdesk/shared";

/*
 * The lawn picture as plain images, for the phone app (it can't draw shapes on a map itself): the aerial photo of the
 * property's area straight from the photo's map server (a WMS "GetMap" link the phone loads), and a see-through PNG of
 * the measured outlines drawn here for exactly the same area and size. The app lays the second on the first.
 */

const R = 6378137;
const mercX = (lng: number) => (R * lng * Math.PI) / 180;
const mercY = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

/** The longer side of the picture, in pixels (sharp on a phone held either way, small enough to load quickly). */
export const LAWN_IMAGE_LONG_SIDE = 1024;

/** The colors the office's lawn picture uses (web: property-image.tsx). */
export const LAWN_COLORS = { turf: "#2ea043", cut: "#f85149", line: "#f0b429", front: "#2f81f7", back: "#a371f7" } as const;
const colorOf = (s: MeasureShape) => (s.kind === "turf" && s.zone ? LAWN_COLORS[s.zone] : LAWN_COLORS[s.kind]);

export type LawnFrame = { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
type Pin = { lat: number; lng: number; pinLat?: number | null; pinLng?: number | null; shapes: MeasureShape[] };

/**
 * The area the picture shows (web mercator meters) and its size in pixels: the outlines with a margin around them, at
 * least 40 m across, and never narrower than 3:4 either way (a long, thin lot still fits a phone screen).
 */
export function lawnFrame(m: Pin): LawnFrame {
  const pts = (m.shapes ?? []).flatMap((s) => s.points);
  const all = pts.length ? pts : [[m.pinLat ?? m.lat, m.pinLng ?? m.lng] as [number, number]];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [lat, lng] of all) {
    const x = mercX(lng), y = mercY(lat);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  // Web mercator stretches distances by 1/cos(latitude): 40 real meters is a bit more on the map.
  const stretch = 1 / Math.cos(((m.pinLat ?? m.lat) * Math.PI) / 180);
  let w = Math.max((maxX - minX) * 1.3, 40 * stretch);
  let h = Math.max((maxY - minY) * 1.3, 40 * stretch);
  if (w / h > 4 / 3) h = (w * 3) / 4;
  if (h / w > 4 / 3) w = (h * 3) / 4;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const width = w >= h ? LAWN_IMAGE_LONG_SIDE : Math.round((LAWN_IMAGE_LONG_SIDE * w) / h);
  const height = h > w ? LAWN_IMAGE_LONG_SIDE : Math.round((LAWN_IMAGE_LONG_SIDE * h) / w);
  return { minX: cx - w / 2, maxX: cx + w / 2, minY: cy - h / 2, maxY: cy + h / 2, width, height };
}

/** The OKMaps leaf-off photo, when no WMS source is offered. */
const FALLBACK_WMS = { url: "https://okmaps.org/geoserver/ogi/wms", layers: "ogi:Aerial2025_Composite", label: "Oklahoma 2025 leaf-off" };

/**
 * The aerial photo for the frame: the one the outlines were traced on when it's a WMS photo still offered, else the
 * newest leaf-off one (as the office's picture does), as a single GetMap image of exactly the frame.
 */
export function lawnBaseImage(frame: LawnFrame, sources: ImagerySource[], tracedOn: string | null) {
  const wms = sources.filter((s) => s.kind === "wms" && !!s.layers);
  const pick = wms.find((s) => `${s.label} (${s.detail})` === tracedOn) ?? wms.find((s) => s.leafOff) ?? wms[0];
  const src = pick ? { url: pick.url, layers: pick.layers!, label: pick.label } : FALLBACK_WMS;
  const q = new URLSearchParams({
    SERVICE: "WMS", VERSION: "1.1.1", REQUEST: "GetMap", LAYERS: src.layers, STYLES: "", FORMAT: "image/jpeg",
    SRS: "EPSG:3857", BBOX: [frame.minX, frame.minY, frame.maxX, frame.maxY].map((v) => v.toFixed(2)).join(","),
    WIDTH: String(frame.width), HEIGHT: String(frame.height),
  });
  return { url: `${src.url}?${q}`, label: src.label };
}

const hex = (c: string) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)] as const;

/** The outlines over a clear background, the same size as the photo: areas lightly filled, edges and lines solid. */
export function lawnOverlayPng(shapes: MeasureShape[], frame: LawnFrame): Buffer {
  const { width: W, height: H } = frame;
  const rgba = new Uint8Array(W * H * 4);
  const toPx = ([lat, lng]: [number, number]) => [
    ((mercX(lng) - frame.minX) / (frame.maxX - frame.minX)) * W,
    ((frame.maxY - mercY(lat)) / (frame.maxY - frame.minY)) * H,
  ] as [number, number];
  // Lines as thick as the office's (2-3 screen pixels) look on a phone showing the picture about 360 points wide.
  const edge = Math.max(2, W / 170);
  const mask = new Float32Array(W * H);

  /** Lays one shape's coverage (0–1 per pixel, within its box) over the picture in its color and strength. */
  const paint = (box: [number, number, number, number], color: string, strength: number) => {
    const [r, g, b] = hex(color);
    for (let y = box[1]; y <= box[3]; y++) for (let x = box[0]; x <= box[2]; x++) {
      const i = y * W + x;
      const a = mask[i] * strength;
      mask[i] = 0;
      if (a <= 0) continue;
      const o = i * 4, da = rgba[o + 3] / 255, oa = a + da * (1 - a);
      rgba[o] = Math.round((r * a + rgba[o] * da * (1 - a)) / oa);
      rgba[o + 1] = Math.round((g * a + rgba[o + 1] * da * (1 - a)) / oa);
      rgba[o + 2] = Math.round((b * a + rgba[o + 2] * da * (1 - a)) / oa);
      rgba[o + 3] = Math.round(oa * 255);
    }
  };
  const boxOf = (px: [number, number][], pad: number): [number, number, number, number] => [
    Math.max(0, Math.floor(Math.min(...px.map((p) => p[0])) - pad)), Math.max(0, Math.floor(Math.min(...px.map((p) => p[1])) - pad)),
    Math.min(W - 1, Math.ceil(Math.max(...px.map((p) => p[0])) + pad)), Math.min(H - 1, Math.ceil(Math.max(...px.map((p) => p[1])) + pad)),
  ];
  /** Inside the polygon (even-odd, sampled at pixel centers). */
  const fill = (px: [number, number][], box: [number, number, number, number]) => {
    for (let y = box[1]; y <= box[3]; y++) {
      const cy = y + 0.5;
      const xs: number[] = [];
      for (let k = 0; k < px.length; k++) {
        const [x1, y1] = px[k], [x2, y2] = px[(k + 1) % px.length];
        if ((y1 <= cy && y2 > cy) || (y2 <= cy && y1 > cy)) xs.push(x1 + ((cy - y1) / (y2 - y1)) * (x2 - x1));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.max(box[0], Math.ceil(xs[k] - 0.5)); x <= Math.min(box[2], Math.floor(xs[k + 1] - 0.5)); x++) mask[y * W + x] = 1;
      }
    }
  };
  /** Along the segments, `edge` wide with soft edges (the strongest of any overlapping segment). */
  const stroke = (px: [number, number][], closed: boolean, box: [number, number, number, number]) => {
    const half = edge / 2;
    const segs = closed ? px.map((p, k) => [p, px[(k + 1) % px.length]] as const) : px.slice(1).map((p, k) => [px[k], p] as const);
    for (const [[ax, ay], [bx, by]] of segs) {
      const x0 = Math.max(box[0], Math.floor(Math.min(ax, bx) - half - 1)), x1 = Math.min(box[2], Math.ceil(Math.max(ax, bx) + half + 1));
      const y0 = Math.max(box[1], Math.floor(Math.min(ay, by) - half - 1)), y1 = Math.min(box[3], Math.ceil(Math.max(ay, by) + half + 1));
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const qx = x + 0.5, qy = y + 0.5;
        const t = Math.max(0, Math.min(1, ((qx - ax) * dx + (qy - ay) * dy) / len2));
        const d = Math.hypot(qx - (ax + t * dx), qy - (ay + t * dy));
        const c = Math.max(0, Math.min(1, half + 0.5 - d));
        const i = y * W + x;
        if (c > mask[i]) mask[i] = c;
      }
    }
  };

  // Areas first (the treated lawn under the left-out beds and buildings), then every edge and line on top.
  const drawn = (shapes ?? []).filter((s) => s.points?.length >= 2).map((s) => ({ s, px: s.points.map(toPx) }));
  for (const kind of ["turf", "cut"] as const) {
    for (const { s, px } of drawn.filter((d) => d.s.kind === kind && d.px.length >= 3)) {
      const box = boxOf(px, 0);
      fill(px, box);
      paint(box, colorOf(s), kind === "cut" ? 0.35 : 0.25);
    }
  }
  for (const { s, px } of drawn) {
    const box = boxOf(px, edge);
    stroke(px, s.kind !== "line", box);
    paint(box, colorOf(s), 1);
  }
  return encodePng(rgba, W, H);
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf: Buffer) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

/** An RGBA picture as a PNG (no filtering: it's mostly clear, which compresses to little). */
export function encodePng(rgba: Uint8Array, W: number, H: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 6 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}
