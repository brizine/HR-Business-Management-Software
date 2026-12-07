/** The website preview Crewdesk serves at /site-preview/: the files it gives out, what it refuses, and building it again with Crewdesk's facts. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WEBSITE_SERVICES } from "@crewdesk/shared";
import { createSitePreview, findWebsiteDir } from "../src/lib/sitePreview";

const scratch = mkdtempSync(join(tmpdir(), "site-preview-test-"));
const websiteDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../website");
let app: FastifyInstance;

beforeAll(async () => {
  const dir = join(scratch, "built");
  mkdirSync(join(dir, "about"), { recursive: true });
  writeFileSync(join(dir, "index.html"), "<h1>Home</h1>");
  writeFileSync(join(dir, "about/index.html"), "<h1>About</h1>");
  writeFileSync(join(dir, "404.html"), "<h1>That page is not here</h1>");
  writeFileSync(join(dir, "app.0123abcdef.js"), "console.log(1)");
  writeFileSync(join(dir, "logo.png"), "png");
  mkdirSync(join(dir, "fonts"), { recursive: true });
  writeFileSync(join(dir, "fonts/raleway.woff2"), "font");
  writeFileSync(join(scratch, "secret.txt"), "outside the preview");
  app = Fastify();
  await app.register(createSitePreview({ dir, websiteDir }).routes);
  await app.ready();
});
afterAll(async () => {
  await app.close();
  rmSync(scratch, { recursive: true, force: true });
});

const get = (url: string, method: "GET" | "HEAD" = "GET") => app.inject({ method, url });

describe("serving the preview", () => {
  it("gives out pages, always marked to stay out of search engines and never kept by the browser", async () => {
    const home = await get("/site-preview/");
    expect(home.statusCode).toBe(200);
    expect(home.body).toBe("<h1>Home</h1>");
    expect(home.headers["content-type"]).toContain("text/html");
    expect(home.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(home.headers["cache-control"]).toBe("no-cache");
    expect((await get("/site-preview/about/")).body).toBe("<h1>About</h1>");
  });

  it("adds the closing slash an address is missing", async () => {
    expect((await get("/site-preview")).headers.location).toBe("/site-preview/");
    const about = await get("/site-preview/about");
    expect(about.statusCode).toBe(302);
    expect(about.headers.location).toBe("/site-preview/about/");
  });

  it("lets the browser keep the script, whose name changes when it does", async () => {
    const js = await get("/site-preview/app.0123abcdef.js");
    expect(js.headers["content-type"]).toContain("text/javascript");
    expect(js.headers["cache-control"]).toContain("immutable");
    expect((await get("/site-preview/logo.png")).headers["content-type"]).toBe("image/png");
    const font = await get("/site-preview/fonts/raleway.woff2");
    expect(font.headers["content-type"]).toBe("font/woff2");
    expect(font.headers["cache-control"]).toContain("max-age=604800");
  });

  it("answers a page that isn't there with the site's own not-found page", async () => {
    const res = await get("/site-preview/no-such-page/");
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain("That page is not here");
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
  });

  it("never reads a file outside the preview", async () => {
    for (const url of ["/site-preview/../secret.txt", "/site-preview/..%2Fsecret.txt", "/site-preview/%2e%2e/secret.txt", "/site-preview/about/../../secret.txt", "/site-preview//etc/passwd"]) {
      const res = await get(url);
      expect(res.body, url).not.toContain("outside the preview");
      expect(res.body, url).not.toContain("root:");
      expect([400, 404], url).toContain(res.statusCode);
    }
  });

  it("answers HEAD without a body", async () => {
    const res = await get("/site-preview/", "HEAD");
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe("");
  });

  it("says so plainly when nothing has been built", async () => {
    const empty = Fastify();
    await empty.register(createSitePreview({ dir: join(scratch, "nothing-here"), websiteDir }).routes);
    const res = await empty.inject({ method: "GET", url: "/site-preview/" });
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain("has not been built yet");
    await empty.close();
  });
});

describe("building the preview with Crewdesk's facts", () => {
  it("finds the website project beside the API", () => {
    expect(findWebsiteDir()).toBe(websiteDir);
  });

  it("puts the company's own phone, hours, towns and open jobs on the pages", async () => {
    const dir = join(scratch, "rebuilt");
    const preview = createSitePreview({
      dir, websiteDir, log: () => {},
      facts: async () => ({
        info: {
          enabled: true, accepting: "open", loginUrl: "https://example.com/login", reviewUrl: null, textNumber: null,
          company: { id: "00000000-0000-4000-8000-000000000001", name: "Pro Spray Lawn & Pest", phone: "4055550199", email: "office@example.com", addressLine1: "9 Preview Rd", addressLine2: null, city: "Norman", state: "OK", zip: "73069", licenseNo: null },
          hours: { mon: { open: "09:00", close: "15:00" }, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null },
          areas: [{ name: "Norman", zips: [] }, { name: "Newcastle", zips: [] }],
        },
        jobs: [{ id: "00000000-0000-4000-8000-000000000002", title: "Route Technician", location: "Norman, OK", payRange: null, description: "Treat lawns.", postedAt: "2026-12-01T00:00:00.000Z" }],
      }),
    });
    expect(await preview.rebuild()).toBe(true);
    const home = readFileSync(join(dir, "index.html"), "utf8");
    expect(home).toContain("405-555-0199");
    expect(home).toContain("9 Preview Rd");
    expect(home).toContain("Norman and Newcastle");
    expect(home).toContain('data-api="/api"');
    expect(home).toContain('content="noindex, nofollow"');
    // Open for new customers: the page is built without the waiting-list mark.
    expect(home).toMatch(/<html lang="en" class=""/);
    expect(readFileSync(join(dir, "employment/route-technician/index.html"), "utf8")).toContain("Route Technician");
    expect(JSON.parse(readFileSync(join(dir, "build.json"), "utf8")).factsFrom).toBe("Crewdesk");
  }, 30_000);

  it("shows a flip of the switch on the very next page view", async () => {
    const dir = join(scratch, "flipped");
    let accepting = "open";
    const preview = createSitePreview({
      dir, websiteDir, log: () => {},
      facts: async () => ({
        info: {
          enabled: true, accepting, loginUrl: null, reviewUrl: null, textNumber: null,
          company: { id: "00000000-0000-4000-8000-000000000001", name: "Pro Spray Lawn & Pest", phone: "4055550199", email: "office@example.com", addressLine1: "9 Preview Rd", addressLine2: null, city: "Norman", state: "OK", zip: "73069", licenseNo: null },
          hours: { mon: { open: "09:00", close: "15:00" }, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null },
          areas: [{ name: "Norman", zips: [] }],
        },
        jobs: [],
      }),
    });
    expect(await preview.rebuild()).toBe(true);
    const site = Fastify();
    await site.register(preview.routes);
    const home = async () => (await site.inject({ method: "GET", url: "/site-preview/" })).body;
    const before = await home();
    expect(before).toMatch(/<html lang="en" class=""/);
    // The page says when it was built; the browser trusts an answer it kept only when that answer is newer.
    expect(before).toMatch(/ data-built="\d{13}"/);

    // The office flips the switch (saving it starts a build) and opens the preview without waiting.
    accepting = "waitlist";
    void preview.rebuild();
    expect(await home()).toMatch(/<html lang="en" class="wait/);

    // Flipped back while that build is still running: the page waits for the build that has the change,
    // not the one that was under way.
    accepting = "waitlist";
    void preview.rebuild();
    accepting = "open";
    void preview.rebuild();
    expect(await home()).toMatch(/<html lang="en" class=""/);
    expect(preview.settled()).toBeNull();
    await site.close();
  }, 30_000);

  it("keeps the pages it has when a build fails", async () => {
    const dir = join(scratch, "kept");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.html"), "<h1>Still here</h1>");
    const said: string[] = [];
    const preview = createSitePreview({ dir, websiteDir, log: (m) => said.push(m), facts: async () => { throw new Error("database is away"); } });
    expect(await preview.rebuild()).toBe(false);
    expect(readFileSync(join(dir, "index.html"), "utf8")).toBe("<h1>Still here</h1>");
    expect(said.join()).toContain("database is away");
  });

  it("does nothing where there is no website project or no facts to give it", async () => {
    expect(await createSitePreview({ dir: join(scratch, "none"), websiteDir }).rebuild()).toBe(false);
  });
});

describe("the request form's services", () => {
  it("are the same list on the website as in Crewdesk", async () => {
    const { FORM_SERVICES } = await import(/* @vite-ignore */ pathToFileURL(join(websiteDir, "src/services.mjs")).href) as { FORM_SERVICES: { key: string; label: string }[] };
    expect(FORM_SERVICES).toEqual(WEBSITE_SERVICES.map((s) => ({ key: s.key, label: s.label })));
  });
});
