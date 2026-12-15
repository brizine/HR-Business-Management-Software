/**
 * Brings the company's photos over from its current website into public/photos, so the new site serves
 * them itself. Until this has been run, each page shows its photos from the current website's address
 * and the live build stops, because those addresses stop working once the old domain is redirected.
 *
 *   node fetch-photos.mjs                    bring over the ones that are missing
 *   node fetch-photos.mjs --all              bring every one over again
 *   node fetch-photos.mjs --from <folder>    copy them from a copy of the current website's wp-content/uploads folder
 *   node fetch-photos.mjs --from-url <address>   download the finished photos from where they're kept for the live
 *                                            build (a storage bucket holding public/photos' files, under the same
 *                                            names); SITE_PHOTOS_URL does the same, for a build command
 *   --to <folder>                            save them somewhere other than public/photos (the checks use this)
 *
 * Each photo is saved no wider than the size in src/photos.mjs and compressed for the web, using the image
 * library that comes with Crewdesk's web app (sharp). Without that library the photos are copied as they are.
 *
 * --from is the dependable way: the current website's host answers some programs with a "checking your
 * browser" page instead of the picture, and this script does not argue with that. It refuses anything
 * that is not a picture and says which ones are still missing.
 *
 * The photos are not kept in the code repository (public/photos is ignored): run this where the site is built.
 * The live site is built by Cloudflare Pages from the repository, so its build command starts with
 * `node fetch-photos.mjs --from-url "$SITE_PHOTOS_URL"`: the finished files sit in a storage bucket of their own.
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OLD_UPLOADS, PHOTOS } from "./src/photos.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const argValue = (flag) => { const at = process.argv.indexOf(flag); return at > -1 ? process.argv[at + 1] ?? "" : null; };
const dir = argValue("--to") ? resolve(argValue("--to")) : join(here, "public", "photos");
const all = process.argv.includes("--all");
const from = argValue("--from") !== null ? resolve(argValue("--from")) : null;
// The finished photos' own address: each file is fetched by its name in public/photos, as it is, no resizing.
const fromUrl = (() => {
  const u = (argValue("--from-url") ?? process.env.SITE_PHOTOS_URL ?? "").trim();
  return u ? (u.endsWith("/") ? u : `${u}/`) : null;
})();
if (argValue("--from-url") !== null && !fromUrl) { console.error("✖ --from-url needs the address the photos are kept at (SITE_PHOTOS_URL is empty)."); process.exit(1); }
/** A photo heavier than this slows a phone down; it is worth saving smaller before the site goes public. */
const HEAVY = 200 * 1024;

/** The first bytes of a JPEG, PNG or WebP file: what came back must be a picture, not a web page. */
function isPicture(bytes) {
  const b = (i) => bytes[i];
  return (b(0) === 0xff && b(1) === 0xd8) || (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47)
    || (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP");
}

/** The image library, when it is installed: it makes a lighter copy at the size the page shows. */
const sharp = await import("sharp").then((m) => m.default, () => null);
async function lighter(bytes, p) {
  if (!sharp) return bytes;
  const img = sharp(bytes).rotate().resize({ width: p.w, withoutEnlargement: true });
  const out = await (p.file.endsWith(".png") ? img.png({ palette: true, quality: 85, compressionLevel: 9 }) : img.jpeg({ quality: p.quality ?? 76, mozjpeg: true })).toBuffer();
  // A copy that came out heavier than the original is no use: keep the original.
  return out.length < bytes.length ? out : bytes;
}

const exists = (path) => stat(path).then(() => true, () => false);
const kb = (n) => `${Math.round(n / 1024)} KB`;

await mkdir(dir, { recursive: true });
const failed = [];
const heavy = [];
let fetched = 0;
let kept = 0;
for (const p of Object.values(PHOTOS)) {
  const to = join(dir, p.file);
  if (!all && await exists(to)) { kept++; continue; }
  try {
    let bytes;
    if (fromUrl) {
      const res = await fetch(`${fromUrl}${encodeURIComponent(p.file)}`, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`${fromUrl} answered ${res.status}`);
      bytes = Buffer.from(await res.arrayBuffer());
      if (!isPicture(bytes)) throw new Error("what came back is not a picture");
    } else if (from) {
      bytes = await readFile(join(from, p.from)).catch(() => { throw new Error(`not in ${from} (looked for ${p.from})`); });
      if (!isPicture(bytes)) throw new Error("that file is not a picture");
    } else {
      const res = await fetch(`${OLD_UPLOADS}${p.from}`, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`the current website answered ${res.status}`);
      bytes = Buffer.from(await res.arrayBuffer());
      if (!isPicture(bytes)) throw new Error("the current website sent a web page, not the picture");
    }
    // Photos from --from-url are already the finished files.
    const saved = fromUrl ? bytes : await lighter(bytes, p);
    await writeFile(to, saved);
    fetched++;
    if (saved.length > HEAVY) heavy.push(`${p.file} (${kb(saved.length)}, ${p.w} × ${p.h})`);
    console.log(`  ✔ ${p.file}  ${kb(saved.length)}${saved.length < bytes.length ? `  (was ${kb(bytes.length)})` : ""}`);
  } catch (e) {
    failed.push(`${p.file}: ${e.message}`);
    console.log(`  ✘ ${p.file}  ${e.message}`);
  }
}

console.log(`\n${fetched} brought over, ${kept} already here, ${failed.length} not fetched.${sharp || fromUrl ? "" : "\nThe image library (sharp) is not installed here, so the photos were copied as they are."}`);
if (heavy.length) console.log(`\nWorth saving smaller before the site goes public:\n  ${heavy.join("\n  ")}`);
if (failed.length) {
  console.log(`\nNot fetched:\n  ${failed.join("\n  ")}\n${from || fromUrl ? "" : "Copy the current website's wp-content/uploads folder to this machine and run this again with --from <that folder>.\n"}`);
  process.exit(1);
}
