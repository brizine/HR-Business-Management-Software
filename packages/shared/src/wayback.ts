/**
 * Esri World Imagery Wayback, for the phone app's measuring: about 200 archived versions of Esri's world imagery since
 * 2014. Most versions reuse the same photo at a given spot, so `findWaybackVersions` asks Esri which versions actually
 * differ there and when each photo was taken. (The website's Measure page does the same with the browser's own XML
 * reader, in apps/web/lib/imagery.ts.) Use with attribution; Esri's terms apply.
 */
export const WAYBACK_URL = "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery";
export const WAYBACK_ATTRIBUTION = "Imagery: Esri, Vantor, Earthstar Geographics, and the GIS User Community (World Imagery Wayback)";

export interface WaybackRelease { num: number; id: string; releaseDate: string; metaName: string }

export interface WaybackVersion {
  release: WaybackRelease;
  /** When the photo at this spot was taken (YYYY-MM-DD), if Esri says. */
  captured: string | null;
  /** Photo detail in meters per pixel, if Esri says. */
  resolution: number | null;
  provider: string | null;
}

/** What `findWaybackVersions` needs from `fetch` (so tests can stand in for Esri). */
export type WaybackFetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; text(): Promise<string>; json(): Promise<unknown> }>;

/** Every Wayback version in Esri's WMTS capabilities, newest first. */
export function parseWaybackReleases(xml: string): WaybackRelease[] {
  const out: WaybackRelease[] = [];
  for (const layer of xml.matchAll(/<Layer\b[^>]*>([\s\S]*?)<\/Layer>/g)) {
    const body = layer[1];
    const title = body.match(/<ows:Title>([^<]*)<\/ows:Title>/)?.[1] ?? "";
    const id = (body.match(/<ows:Identifier>([^<]*)<\/ows:Identifier>/)?.[1] ?? "").trim();
    const template = body.match(/<ResourceURL\b[^>]*\btemplate="([^"]*)"/)?.[1] ?? "";
    const num = Number(template.match(/\/tile\/(\d+)\//)?.[1]);
    const date = title.match(/(\d{4}-\d{2}-\d{2})/)?.[1];
    const m = id.match(/^WB_(\d{4})_R(\d+)$/i);
    if (num && date && m) out.push({ num, id, releaseDate: date, metaName: `${m[1]}_r${m[2].padStart(2, "0")}` });
  }
  return out.sort((a, b) => b.releaseDate.localeCompare(a.releaseDate));
}

export const waybackTileUrl = (num: number) => `${WAYBACK_URL}/WMTS/1.0.0/default028mm/MapServer/tile/${num}/{z}/{y}/{x}`;

/** December to March: deciduous trees are usually bare in Oklahoma. */
export const isLeafOffDate = (iso: string | null) => !!iso && [12, 1, 2, 3].includes(Number(iso.slice(5, 7)));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2024-01-12" → "Jan 12, 2024". */
export const formatCapturedDate = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? "?"} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;

/** The map tile at this spot and zoom. */
export function tileFor(lat: number, lng: number, z: number) {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const r = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return { x, y };
}

const aborted = () => Object.assign(new Error("Aborted"), { name: "AbortError" });

async function captureInfo(get: WaybackFetch, release: WaybackRelease, lat: number, lng: number, z: number) {
  const layerId = Math.min(13, Math.max(0, 23 - z));
  const q = [
    ["geometry", `${lng},${lat}`], ["geometryType", "esriGeometryPoint"], ["inSR", "4326"], ["spatialRel", "esriSpatialRelIntersects"],
    ["outFields", "SRC_DATE2,SRC_RES,NICE_DESC"], ["returnGeometry", "false"], ["f", "json"],
  ].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  try {
    const res = await get(`https://metadata.maptiles.arcgis.com/arcgis/rest/services/World_Imagery_Metadata_${release.metaName}/MapServer/${layerId}/query?${q}`);
    const a = ((await res.json()) as { features?: { attributes?: Record<string, unknown> }[] } | null)?.features?.[0]?.attributes;
    if (!a) return { captured: null, resolution: null, provider: null };
    return {
      captured: typeof a.SRC_DATE2 === "number" ? new Date(a.SRC_DATE2).toISOString().slice(0, 10) : null,
      resolution: typeof a.SRC_RES === "number" ? a.SRC_RES : null,
      provider: typeof a.NICE_DESC === "string" && a.NICE_DESC.trim() ? a.NICE_DESC.trim() : null,
    };
  } catch {
    return { captured: null, resolution: null, provider: null };
  }
}

/** Different versions can carry the same photo (same capture date): keep the newest of each. */
function distinct(versions: WaybackVersion[]) {
  const seen = new Set<string>();
  return versions
    .filter((v) => {
      if (!v.captured) return true;
      if (seen.has(v.captured)) return false;
      seen.add(v.captured);
      return true;
    })
    .map((v) => ({ ...v }));
}

/**
 * The Wayback versions whose photo at this spot differs from the next newer one, newest first, with the date each
 * photo was taken. Follows Esri's "tilemap" pointers: each answer names the version whose tile is actually shown, so
 * every version that reuses it is skipped. `onProgress` gets the list so far as it fills in.
 */
export async function findWaybackVersions(
  lat: number, lng: number, zoom: number,
  opts: { fetch?: WaybackFetch; signal?: AbortSignal; onProgress?: (soFar: WaybackVersion[]) => void } = {},
): Promise<WaybackVersion[]> {
  const get: WaybackFetch = opts.fetch ?? ((url, init) => fetch(url, init));
  const caps = await get(`${WAYBACK_URL}/MapServer/WMTS/1.0.0/WMTSCapabilities.xml`, { signal: opts.signal });
  if (!caps.ok) throw new Error("Couldn't load Esri's list of photo dates");
  const releases = parseWaybackReleases(await caps.text());
  const z = Math.min(19, Math.max(12, Math.round(zoom)));
  const { x, y } = tileFor(lat, lng, z);
  const index = new Map(releases.map((r, i) => [r.num, i]));
  const versions: WaybackVersion[] = [];
  const pending: Promise<void>[] = [];
  const report = () => { if (!opts.signal?.aborted) opts.onProgress?.(distinct(versions)); };
  let i = 0;
  while (i < releases.length && versions.length < 40) {
    if (opts.signal?.aborted) throw aborted();
    const r = releases[i];
    const res = await get(`${WAYBACK_URL}/MapServer/tilemap/${r.num}/${z}/${y}/${x}`, { signal: opts.signal });
    const body = (await res.json().catch(() => null)) as { data?: number[]; select?: number[] } | null;
    if (!body?.data?.[0]) { i++; continue; }
    const actual = body.select?.[0] ?? r.num;
    const at = index.get(actual) ?? i;
    if (!versions.some((v) => v.release.num === actual)) {
      const v: WaybackVersion = { release: releases[at], captured: null, resolution: null, provider: null };
      versions.push(v);
      pending.push(captureInfo(get, v.release, lat, lng, z).then((info) => { Object.assign(v, info); report(); }));
      report();
    }
    i = Math.max(at, i) + 1;
  }
  await Promise.all(pending);
  return distinct(versions);
}
