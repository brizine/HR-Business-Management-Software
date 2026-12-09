import { describe, expect, it } from "vitest";
import { CROP_HEIGHT, CROP_MARGIN, CROP_MIN_WIDTH, cropOf, cropSize } from "../src/measureCrop";

const mercY = (lat: number) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI;

// A front lawn about 30 m wide and 60 m deep in Norman, OK, with a bed cut out of it.
const lawn = [
  { points: [[35.2226, -97.4395], [35.22314, -97.4395], [35.22314, -97.43917], [35.2226, -97.43917]] as [number, number][] },
  { points: [[35.2227, -97.4394], [35.2228, -97.4394], [35.2228, -97.4393]] as [number, number][] },
];

describe("cropping a measurement's picture to the measured area", () => {
  it("leaves the same small margin on every side of the traced shapes", () => {
    const c = cropOf(lawn)!;
    const dx = -97.43917 - -97.4395, dy = mercY(35.22314) - mercY(35.2226);
    const pad = Math.max(dx, dy) * CROP_MARGIN;
    expect(c.west).toBeCloseTo(-97.4395 - pad, 9);
    expect(c.east).toBeCloseTo(-97.43917 + pad, 9);
    expect(mercY(c.south)).toBeCloseTo(mercY(35.2226) - pad, 9);
    expect(mercY(c.north)).toBeCloseTo(mercY(35.22314) + pad, 9);
    // Every point of every shape is inside the crop.
    for (const [lat, lng] of lawn.flatMap((s) => s.points)) {
      expect(lat).toBeGreaterThan(c.south); expect(lat).toBeLessThan(c.north);
      expect(lng).toBeGreaterThan(c.west); expect(lng).toBeLessThan(c.east);
    }
  });

  it("knows the area's shape as the map draws it: this lawn is taller than wide", () => {
    const c = cropOf(lawn)!;
    expect(c.aspect).toBeGreaterThan(0.5);
    expect(c.aspect).toBeLessThan(0.65);
  });

  it("has nothing to crop to without a traced shape", () => {
    expect(cropOf([])).toBeNull();
    expect(cropOf(undefined)).toBeNull();
    expect(cropOf([{ points: [[35.2, -97.4]] }])).toBeNull();
    expect(cropOf([{ points: [[35.2, -97.4], [35.2, -97.4]] }])).toBeNull();
  });

  it("still gives a straight line some room around it", () => {
    const c = cropOf([{ points: [[35.2, -97.401], [35.2, -97.4]] }])!;
    expect(c.north).toBeGreaterThan(35.2);
    expect(c.south).toBeLessThan(35.2);
    expect(Number.isFinite(c.aspect)).toBe(true);
  });
});

describe("the size of the cropped picture", () => {
  it("takes the area's shape: a tall yard gets a tall, narrow picture, not a wide strip", () => {
    const s = cropSize(0.55, 800);
    expect(s.height).toBe(CROP_HEIGHT.max);
    expect(s.width).toBe(Math.round(CROP_HEIGHT.max * 0.55));
    expect(s.width / s.height).toBeCloseTo(0.55, 2);
  });

  it("a wide yard fills the width with a shorter picture", () => {
    const s = cropSize(2.5, 800);
    expect(s).toEqual({ width: 800, height: 320 });
  });

  it("stays within the height limits and never gets too narrow for the photo's credit line", () => {
    expect(cropSize(10, 800).height).toBe(CROP_HEIGHT.min);
    expect(cropSize(10, 800).width).toBe(800);
    const thin = cropSize(0.2, 800);
    expect(thin.width).toBe(CROP_MIN_WIDTH);
    expect(thin.height).toBe(CROP_HEIGHT.max);
  });

  it("fits a narrow space (a phone) without going wider than it", () => {
    const s = cropSize(1.6, 300);
    expect(s).toEqual({ width: 300, height: 188 });
    expect(cropSize(0.55, 200).width).toBe(200);
  });
});
