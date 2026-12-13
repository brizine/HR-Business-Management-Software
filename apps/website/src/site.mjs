/**
 * What the whole site knows about the company. The facts that change (phone, hours, towns, open or waiting
 * list, the login link) are kept in Crewdesk under Marketing → Website and read from there when the site is
 * built; the values below are what the site says when Crewdesk has not been asked or cannot be reached.
 * They are the facts on the company's current website.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const SITE = {
  /** Where the finished site lives. Addresses in the sitemap and the page headers are built from this. */
  url: "https://www.prospray.net",
  name: "Pro Spray Lawn & Pest",
  short: "Pro Spray",
  /** Crewdesk's public address, which the forms send to. */
  api: "https://management.prospray.net/api",
  /** The Crewdesk customer portal: where My Account goes. */
  portal: "https://management.prospray.net/portal",
  facebook: "https://www.facebook.com/Pro-Spray-Lawn-Pest-LLC-486655664868363/",
  /** Google Analytics measurement ID ("G-…"). Empty: no analytics script is loaded. */
  analyticsId: "",
  /** When the company opened its doors: January 2002. The years in business on the pages are counted from this. */
  founded: { year: 2002, month: 1 },
};

/** Whole years in business on a given day: 24 through December 2026, 25 from January 2027, and so on. */
export const yearsInBusiness = (now = new Date()) => now.getFullYear() - SITE.founded.year - (now.getMonth() + 1 < SITE.founded.month ? 1 : 0);

const WEEKDAY = { open: "08:00", close: "17:00" };
export const FALLBACK = {
  accepting: "waitlist",
  phone: "(405) 447-4390",
  email: "info@prospraylawns.com",
  addressLine1: "1601 Deskin Dr",
  addressLine2: null,
  city: "Norman",
  state: "OK",
  zip: "73069",
  licenseNo: null,
  hours: { mon: WEEKDAY, tue: WEEKDAY, wed: WEEKDAY, thu: WEEKDAY, fri: WEEKDAY, sat: null, sun: null },
  areas: [{ name: "Norman", zips: [] }, { name: "Moore", zips: [] }, { name: "South Oklahoma City", zips: [] }],
  // The Crewdesk customer portal (the company is added to it when the build knows which).
  loginUrl: "https://management.prospray.net/portal",
  reviewUrl: null,
  textNumber: null,
};

/** The Crewdesk customer portal at its usual address, for the company when the build knows which. */
const portalLink = (companyId) => (companyId ? `${FALLBACK.loginUrl}?c=${encodeURIComponent(companyId)}` : FALLBACK.loginUrl);

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const DAY_NAMES = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
const SCHEMA_DAYS = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };

/** "8 am", "4:30 pm". */
export function clockWords(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}

/** Hours in words, days with the same times grouped: "Monday to Friday, 8 am to 5 pm". */
export function hoursLines(hours) {
  const out = [];
  let i = 0;
  while (i < DAYS.length) {
    const h = hours[DAYS[i]];
    if (!h) { i++; continue; }
    let j = i;
    while (j + 1 < DAYS.length && hours[DAYS[j + 1]] && hours[DAYS[j + 1]].open === h.open && hours[DAYS[j + 1]].close === h.close) j++;
    out.push(`${i === j ? DAY_NAMES[DAYS[i]] : `${DAY_NAMES[DAYS[i]]} to ${DAY_NAMES[DAYS[j]]}`}, ${clockWords(h.open)} to ${clockWords(h.close)}`);
    i = j + 1;
  }
  return out;
}

/** Opening hours the way Google reads them. */
export function hoursSchema(hours) {
  const groups = new Map();
  for (const d of DAYS) {
    const h = hours[d];
    if (!h) continue;
    const key = `${h.open}-${h.close}`;
    groups.set(key, [...(groups.get(key) ?? []), SCHEMA_DAYS[d]]);
  }
  return [...groups].map(([key, days]) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: days, opens: key.split("-")[0], closes: key.split("-")[1] }));
}

const digits = (p) => String(p ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
/** "+14054474390", for tel: and sms: links. */
export const e164 = (p) => (digits(p).length === 10 ? `+1${digits(p)}` : "");
/** "405-447-4390": how the number is written on the page. */
export const phoneWords = (p) => (digits(p).length === 10 ? `${digits(p).slice(0, 3)}-${digits(p).slice(3, 6)}-${digits(p).slice(6)}` : String(p ?? ""));

/** "Norman, Moore and South Oklahoma City". */
export const listWords = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

const filled = (v) => (typeof v === "string" ? v.trim() !== "" : v != null);

/**
 * The company facts for this build: Crewdesk's where it has them, the fallback where it has none.
 * `source` says where they came from, for the build's own report.
 */
export async function loadFacts({ api, company, off, file, timeoutMs = 4000 } = {}) {
  let live = null, source = "the site's own copy (Crewdesk was not asked)";
  if (file) {
    // Crewdesk building the preview itself hands the facts over in a file, so nothing is asked over the network.
    const body = JSON.parse(readFileSync(file, "utf8")).info;
    if (body?.enabled) { live = body; source = "Crewdesk"; }
    else source = "the site's own copy (the website is switched off in Crewdesk)";
  } else if (!off && api) {
    try {
      const res = await fetch(`${api.replace(/\/$/, "")}/public/website/info${company ? `?company=${company}` : ""}`, { signal: AbortSignal.timeout(timeoutMs) });
      const body = res.ok ? await res.json() : null;
      if (body?.enabled) { live = body; source = "Crewdesk"; }
      else source = res.ok ? "the site's own copy (the website is switched off in Crewdesk)" : `the site's own copy (Crewdesk answered ${res.status})`;
    } catch (e) {
      source = `the site's own copy (Crewdesk could not be reached: ${e.name})`;
    }
  }
  const c = live?.company ?? {};
  const pick = (a, b) => (filled(a) ? a : b);
  const facts = {
    accepting: live?.accepting === "open" ? "open" : live ? "waitlist" : FALLBACK.accepting,
    phone: pick(c.phone, FALLBACK.phone),
    email: pick(c.email, FALLBACK.email),
    // An address comes over whole or not at all: half of Crewdesk's and half of the fallback is nobody's address.
    ...(filled(c.addressLine1) && filled(c.city) && filled(c.zip)
      ? { addressLine1: c.addressLine1, addressLine2: c.addressLine2 || null, city: c.city, state: c.state || FALLBACK.state, zip: c.zip }
      : { addressLine1: FALLBACK.addressLine1, addressLine2: FALLBACK.addressLine2, city: FALLBACK.city, state: FALLBACK.state, zip: FALLBACK.zip }),
    licenseNo: pick(c.licenseNo, FALLBACK.licenseNo),
    hours: live?.hours ?? FALLBACK.hours,
    areas: live?.areas?.length ? live.areas : FALLBACK.areas,
    // Crewdesk's link when it has one (the link set on Settings → Website, else its customer portal); otherwise the
    // portal at Crewdesk's usual address.
    loginUrl: live?.loginUrl || portalLink(company ?? (file ? c.id : null)),
    reviewUrl: live?.reviewUrl ?? FALLBACK.reviewUrl,
    textNumber: live?.textNumber ?? FALLBACK.textNumber,
    companyId: company ?? (file ? c.id : null) ?? null,
  };
  return { facts, source };
}

/* ───────────── Lawn tips ───────────── */

export const SEASON_NAMES = { spring: "Spring", summer: "Summer", fall: "Fall", winter: "Winter" };
/** The season a day falls in: spring is March to May, summer June to August, fall September to November, winter the rest. */
export const seasonOf = (date) => ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "fall", "fall", "fall", "winter"][date.getMonth()];

/** The site's own three tips, used until the office keeps tips in Crewdesk. */
export const builtInTips = () => JSON.parse(readFileSync(new URL("./tips.json", import.meta.url), "utf8"));

/**
 * The lawn tips for this build: the ones the office keeps in Crewdesk (Marketing → Website → Lawn Tips) once it
 * has started keeping them there, even when that is none; otherwise the site's own.
 */
export async function loadTips({ api, company, off, file, timeoutMs = 4000 } = {}) {
  const own = () => ({ tips: builtInTips(), source: "the site's own copy", pictures: [], picturesMissing: 0 });
  if (file) {
    const handed = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(handed.tips) ? { source: "Crewdesk", ...(await withPictures(handed.tips, { dir: handed.pictureDir ?? null, offline: true })) } : own();
  }
  if (off || !api) return own();
  try {
    const res = await fetch(`${api.replace(/\/$/, "")}/public/website/tips${company ? `?company=${company}` : ""}`, { signal: AbortSignal.timeout(timeoutMs) });
    const tips = res.ok ? (await res.json()).tips : null;
    return Array.isArray(tips) ? { source: "Crewdesk", ...(await withPictures(tips, { from: new URL(api).origin })) } : own();
  } catch {
    return own();
  }
}

/* ───────────── A tip's pictures ───────────── */

// A picture the office uploaded in Crewdesk's builder: Crewdesk hands the tip over with the picture's own address
// there. The site keeps a copy of its own (so a page never waits on Crewdesk, and never shows a picture it can't
// vouch for), under /tip-pictures/.
const PICTURE = /<img\b[^>]*?\ssrc="([^"]*\/public\/email-image\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))"[^>]*>/gi;
const ANY_PICTURE = /<a\b[^>]*>\s*<img\b[^>]*>\s*<\/a>|<img\b[^>]*>/gi;
const MAX_PICTURE_BYTES = 6 * 1024 * 1024;
/** jpg, png or gif, told from the file's first bytes; null for anything else. */
function pictureKind(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length > 6 && /^GIF8[79]a$/.test(b.toString("latin1", 0, 6))) return "gif";
  return null;
}
/**
 * The tips with their pictures brought into the site: each picture's bytes (from the folder Crewdesk handed over,
 * or fetched from the Crewdesk the tips came from) and its place in the site, and each tip's words pointing there.
 * A picture that can't be had, and any picture from somewhere else, is taken out of the tip.
 */
export async function withPictures(tips, { dir = null, offline = false, from = null, timeoutMs = 15000 } = {}) {
  const got = new Map(); // id → { file, data } | null
  const fetchOne = async (id, src) => {
    try {
      let data = null;
      if (dir) { const name = readdirSync(dir).find((f) => f.startsWith(`${id}.`)); if (name) data = readFileSync(join(dir, name)); }
      // Fetched only from the Crewdesk the tips themselves came from.
      if (!data && !offline && from && src.startsWith(`${from}/`)) {
        const res = await fetch(src, { signal: AbortSignal.timeout(timeoutMs) });
        if (res.ok) data = Buffer.from(await res.arrayBuffer());
      }
      const kind = data && data.length <= MAX_PICTURE_BYTES ? pictureKind(data) : null;
      return kind ? { file: `tip-pictures/${id}.${kind}`, data } : null;
    } catch {
      return null;
    }
  };
  let missing = 0;
  const out = [];
  for (const t of tips) {
    let body = String(t?.body ?? "");
    for (const m of [...body.matchAll(PICTURE)]) { const id = m[2].toLowerCase(); if (!got.has(id)) got.set(id, await fetchOne(id, m[1].replaceAll("&amp;", "&"))); }
    body = body.replace(ANY_PICTURE, (whole) => {
      const m = new RegExp(PICTURE.source, "i").exec(whole);
      const pic = m ? got.get(m[2].toLowerCase()) : null;
      if (!pic) { missing++; return ""; }
      return whole.replace(m[1], `/${pic.file}`);
    });
    out.push({ ...t, body });
  }
  return { tips: out, pictures: [...got.values()].filter(Boolean), picturesMissing: missing };
}

/**
 * The job templates switched on under Hiring in Crewdesk, for the Employment page, and the "next available
 * position" line (the My Next Career button) while it is on. Nothing when Crewdesk can't be asked.
 */
export async function loadJobs({ api, company, off, file, timeoutMs = 4000 } = {}) {
  // A posting is built in Crewdesk's builder and can carry pictures: the site keeps its own copies, like a tip's.
  const from = async (d, where) => {
    const jobs = d?.jobs ?? [];
    const kept = await withPictures(jobs.map((j) => ({ ...j, body: j.html ?? "" })), where);
    return { jobs: kept.tips.map(({ body, ...j }) => ({ ...j, html: body })), general: d?.general ?? null, pictures: kept.pictures, picturesMissing: kept.picturesMissing };
  };
  if (file) { const handed = JSON.parse(readFileSync(file, "utf8")); return from(handed, { dir: handed.pictureDir ?? null, offline: true }); }
  if (off || !api) return from(null, { offline: true });
  try {
    const res = await fetch(`${api.replace(/\/$/, "")}/public/website/jobs${company ? `?company=${company}` : ""}`, { signal: AbortSignal.timeout(timeoutMs) });
    return from(res.ok ? await res.json() : null, { from: new URL(api).origin });
  } catch {
    return from(null, { offline: true });
  }
}
