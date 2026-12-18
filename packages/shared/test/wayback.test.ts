import { describe, expect, it } from "vitest";
import { WAYBACK_URL, findWaybackVersions, formatCapturedDate, isLeafOffDate, parseWaybackReleases, tileFor, waybackTileUrl, type WaybackFetch } from "../src/wayback";

const layer = (title: string, id: string, num: number) => `
  <Layer>
    <ows:Title>${title}</ows:Title>
    <ows:Identifier>${id}</ows:Identifier>
    <Style isDefault="true"><ows:Title>Default Style</ows:Title><ows:Identifier>default</ows:Identifier></Style>
    <ResourceURL format="image/jpeg" resourceType="tile" template="${WAYBACK_URL}/WMTS/1.0.0/default028mm/MapServer/tile/${num}/{TileMatrix}/{TileRow}/{TileCol}"/>
  </Layer>`;
const CAPS = `<?xml version="1.0"?><Capabilities><Contents>
  ${layer("World Imagery (Wayback 2023-01-11)", "WB_2023_R01", 300)}
  ${layer("World Imagery (Wayback 2025-02-20)", "WB_2025_R02", 500)}
  ${layer("World Imagery (Wayback 2024-06-06)", "WB_2024_R10", 400)}
  ${layer("Not a version", "something_else", 9)}
  <TileMatrixSet><ows:Identifier>default028mm</ows:Identifier></TileMatrixSet>
</Contents></Capabilities>`;

describe("Esri Wayback photo dates (for the app's measuring)", () => {
  it("reads Esri's list of versions, newest first", () => {
    const r = parseWaybackReleases(CAPS);
    expect(r.map((x) => x.num)).toEqual([500, 400, 300]);
    expect(r[0]).toEqual({ num: 500, id: "WB_2025_R02", releaseDate: "2025-02-20", metaName: "2025_r02" });
    expect(r[1].metaName).toBe("2024_r10");
  });

  it("finds the versions whose photo differs at a spot, skipping ones that reuse it, with when each was taken", async () => {
    const asked: string[] = [];
    const get: WaybackFetch = async (url) => {
      asked.push(url);
      const json = (v: unknown) => ({ ok: true, text: async () => "", json: async () => v });
      if (url.endsWith("WMTSCapabilities.xml")) return { ok: true, text: async () => CAPS, json: async () => null };
      // The 2025 version shows the 2024 version's tile here; the 2023 version has its own.
      if (url.includes("/tilemap/500/")) return json({ data: [1], select: [400] });
      if (url.includes("/tilemap/300/")) return json({ data: [1] });
      if (url.includes("/tilemap/")) throw new Error(`not expected: ${url}`);
      if (url.includes("Metadata_2024_r10")) return json({ features: [{ attributes: { SRC_DATE2: Date.UTC(2024, 0, 12), SRC_RES: 0.3, NICE_DESC: "Vantor" } }] });
      if (url.includes("Metadata_2023_r01")) return json({ features: [{ attributes: { SRC_DATE2: Date.UTC(2022, 6, 4), SRC_RES: 0.5 } }] });
      return json(null);
    };
    const seen: number[] = [];
    const v = await findWaybackVersions(35.2005, -97.4398, 19, { fetch: get, onProgress: (s) => seen.push(s.length) });
    expect(v.map((x) => x.release.num)).toEqual([400, 300]);
    expect(v[0]).toMatchObject({ captured: "2024-01-12", resolution: 0.3, provider: "Vantor" });
    expect(v[1]).toMatchObject({ captured: "2022-07-04", provider: null });
    // The 2024 version was never asked about on its own: the 2025 one pointed at it.
    expect(asked.some((u) => u.includes("/tilemap/400/"))).toBe(false);
    expect(seen.length).toBeGreaterThan(0);
    const { x, y } = tileFor(35.2005, -97.4398, 19);
    expect(asked).toContain(`${WAYBACK_URL}/MapServer/tilemap/500/19/${y}/${x}`);
  });

  it("stops when told to", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const get: WaybackFetch = async () => ({ ok: true, text: async () => CAPS, json: async () => ({ data: [1] }) });
    await expect(findWaybackVersions(35.2, -97.44, 19, { fetch: get, signal: ctl.signal })).rejects.toThrow("Aborted");
  });

  it("winter dates, tile addresses and dates for people", () => {
    expect(isLeafOffDate("2024-01-12")).toBe(true);
    expect(isLeafOffDate("2024-12-30")).toBe(true);
    expect(isLeafOffDate("2024-07-04")).toBe(false);
    expect(isLeafOffDate(null)).toBe(false);
    expect(waybackTileUrl(400)).toBe(`${WAYBACK_URL}/WMTS/1.0.0/default028mm/MapServer/tile/400/{z}/{y}/{x}`);
    expect(formatCapturedDate("2024-01-12")).toBe("Jan 12, 2024");
    expect(tileFor(0, 0, 1)).toEqual({ x: 1, y: 1 });
  });
});
