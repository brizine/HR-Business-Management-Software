# The public website

Plain pages for www.prospray.net, built ahead of time by one Node script. The site keeps the look, the
menu, the order of services and the wording of the company's current website (www.prospraylawns.com), with
the improvements underneath: no page builder, one style sheet inside each page, one small script, and
forms that save into Crewdesk. There is nothing to install.

```bash
node build.mjs --preview --serve   # build, then open http://localhost:4321/site-preview/
```

```bash
node check.mjs                     # the checks CI runs (pnpm test)
```

```bash
node fetch-photos.mjs --from <a copy of the current site's wp-content/uploads folder>
```

```bash
node old-domain.mjs                # the redirect rules for prospraylawns.com as an .htaccess file
```

```bash
node old-domain.mjs --cloudflare   # the same as Cloudflare Redirect Rules (prospraylawns.com's DNS is at Cloudflare)
```

## Publishing (Cloudflare Pages)

The live site is a Cloudflare Pages project built from this repository's `production` branch (the branch
GitHub's checks move forward), at `www.prospray.net`: root directory `apps/website` (it needs nothing from the
rest of the repository, so nothing is installed), build command
`node fetch-photos.mjs --from-url "$SITE_PHOTOS_URL" && node build.mjs`, output folder `dist`, and the
variables `NODE_VERSION` = `22` and `SITE_PHOTOS_URL` = the public address of the storage bucket that holds the
finished photos (see Photos). The build asks Crewdesk for the company facts, open jobs and lawn
tips, and stops if anything is still to confirm. The pages read the open/waiting-list switch and job openings
from Crewdesk as they open; the tips and facts are written in when the site is built, so Crewdesk asks for a
new build through the project's **deploy hook** (Settings → Builds → Deploy hooks), kept in Crewdesk's
`SITE_DEPLOY_HOOK` setting, a minute after the last change to them.

## Where things are

| | |
|---|---|
| `src/pages/*.mjs` | One file per page (or group of pages). The wording lives here. |
| `src/services.mjs` | The six services in the company's order, and the names Crewdesk knows them by. |
| `src/service.mjs` | The shape every service page shares. |
| `src/parts.mjs` | The forms, the page bands, the services tiles, the contact card. |
| `src/photos.mjs` | The photos: where each is on the current site and the name it is saved under. |
| `src/layout.mjs` | Header, menu, footer, bottom bar, and what Google is told about the business. |
| `src/styles.css`, `src/app.js` | The one style sheet and the one script. |
| `src/instant.js`, `src/instant.css` | The instant estimate page's own script (its small map: photo tiles, drag, pinch, tap to shade) and styles, added to that page only. |
| `src/site.mjs` | The company facts used when Crewdesk has not been asked. |
| `src/tips.json` | The site's own three lawn tips, used until the office keeps tips in Crewdesk. |
| `src/legal/` | The privacy policy and terms. |
| `public/` | Logo, icons and the five typefaces (`public/fonts`, with their license). |

## The look

The design is the current site's: its typefaces (Raleway, Open Sans, Montserrat, Fauna One and Playfair
Display, served from the site itself), its greens, lime and coral, the photo behind the home page's
estimate form, the Why Choose Us columns, the customer quotes, the six service tiles and the dark footer.
The menu is About, Services (opening to the six), Lawn Tips, Contact Us and Employment, then the My Account button
(the Crewdesk customer portal).

## The forms

Every form on the site is one step and posts to Crewdesk (`/public/website/requests`), which files it on
the customer's timeline and lists it under Marketing → Website. A form says what it is with `data-kind`:

| `data-kind` | The form | Where |
|---|---|---|
| `estimate` | Get An Estimate! (saved as a waiting-list request while the company is full) | Home, every service page, `/free-estimate/` |
| `message` | Contact Us | `/contact/` |
| `start` | Start Service | none now: the page is gone (accepting an estimate starts service), and its old address forwards to `/free-estimate/` |

The Employment page lists the jobs open under Hiring in Crewdesk; its application posts to that job.

## Facts come from Crewdesk

Phone, address, hours, towns served, the My Account link, the open-or-waiting-list switch and the open
jobs are kept in Crewdesk (Marketing → Website, Company info, Hiring). My Account goes to the Crewdesk
customer portal unless a different login link is set there. The build asks Crewdesk for them, and
each page asks again for the switch, the texting number and the jobs, so those change without a rebuild.
Crewdesk never hands out a kept copy of that answer, and each page carries the time it was built
(`data-built`): the answer a visitor's browser kept from the page before is used at once only when it is newer
than the page, and Crewdesk is asked again either way. So a flip of the switch shows on the next page opened.

**Lawn Tips.** The office writes the tips in Crewdesk (Marketing → Website → Lawn Tips): a title, a summary,
the tip's own words, the seasons it is for and whether it shows. The build asks Crewdesk for them and makes
the Lawn Tips page and a page for each tip (`src/pages/lawn-tips.mjs`). The office drags its tips into order in
Crewdesk and the site lists them exactly as given; a tip for the season of the day is marked "In season now"
(the page's script marks them again on the visitor's own day). The site's own tips, which nobody has ordered,
are put with the season's first. Until the
office has opened Lawn Tips in Crewdesk, or when Crewdesk is not asked, the site uses its own three
(`src/tips.json`), which is also what Crewdesk starts the office's list from. A tip's words may carry three
blanks the build fills in: `{{TOWNS}}`, `{{PHONE}}` and `{{OR_TEXT}}`. Unlike the switch and the jobs, a new
or changed tip needs the site built again; Crewdesk rebuilds the preview by itself when a tip is saved.

The office builds a tip in Crewdesk's block builder (the one its email templates use), and Crewdesk hands it
over as HTML already drawn: rows (`.cdp-row`) of columns (`.cdp-col`) of blocks, each with its own size,
colour and spacing, which `src/styles.css` lays side by side and stacks on a phone. **Pictures** in a tip are
the office's uploads in Crewdesk. The build brings each one into the site, under `/tip-pictures/`, and points
the tip at that copy: from the folder Crewdesk hands its own preview build, or fetched from the Crewdesk the
tips came from for a published build. A picture that can't be had, and any picture from somewhere else, is
taken out of the tip (`build.json` counts both).

**Call or Text.** When texting is connected in Crewdesk and its number is the office's own, the header,
footer, Contact Us and the wording say "Call or Text", and phones get a Text button in the bottom bar.
When Crewdesk texts from a different number, that number is shown on a line of its own. With no texting
number the site says "call" only. Nothing about this is typed into the site.

**Years in business.** The company opened in January 2002 (`SITE.founded` in `src/site.mjs`). Pages print
the years with `years()`, counted on the day of the build; the page's script counts again from the
visitor's own date, so the number and the copyright year turn over each January with no rebuild.

## Photos

The photos are the current site's. They are not kept in this repository (`public/photos` is ignored).
Until they are saved there, each page shows them from the current site's address, which is fine for the
preview and must not go live: those addresses stop working when the old domain is redirected.

`node fetch-photos.mjs` saves them into `public/photos` under the names in `src/photos.mjs`, no wider than
the page shows them and compressed for the web (about half the weight). The current site's host answers
some programs with a "checking your browser" page instead of the picture; the script refuses that and
says so. The dependable way is `--from` with a copy of the current site's `wp-content/uploads` folder.

For the live build, the finished files (what `public/photos` holds after the above, under the same names) are
kept in a Cloudflare R2 bucket of their own with public read access, `prospray-site-photos`, kept apart from
Crewdesk's private bucket. The Pages build downloads them first with `--from-url` (or `SITE_PHOTOS_URL`), as
they are, and refuses anything that isn't a picture. A new or changed photo goes into that bucket under its
file name in `src/photos.mjs`.

## The preview

Crewdesk serves the preview build at `/site-preview/`, hidden from search engines, and rebuilds it with its
own facts when the Website settings are saved (`apps/api/src/lib/sitePreview.ts`).

In the preview, a fact that came from the old site and needs the owner's yes is highlighted (`confirm()` in
a page), and a note to the owner sits in a yellow box (`todo()`). `/site-preview/review/` lists them all,
with every photo still shown from the current site.

## Going live

`node build.mjs` builds the live site into `dist/`. It stops while any fact or photo is still outstanding:

- a fact is settled by taking `confirm(ctx, …)` off the sentence once the owner has agreed it (or changed it);
- the photos are settled by running `fetch-photos.mjs` where the site is built.

The address of the site (`SITE.url`) and the analytics ID are in `src/site.mjs`.

## The instant estimate

While the office has **Instant estimate** chosen (Marketing → Website → Getting requests in Crewdesk; the site reads it on every page),
every estimate form starts with a **Get My Price Now** button and the phone bar's Free Estimate button goes to
`/instant-estimate/`. That page finds the address (`/public/website/instant/suggest` and `/locate`), shows the aerial
photo a tile at a time through Crewdesk (`/instant/photo/z/x/y`), lets the visitor shade the front and back lawn and
leave out the house or beds, then sends the address, shapes and details to `/public/website/instant/start` and opens
the estimate Crewdesk makes. Crewdesk works the size and prices out itself. With the request form chosen, the page
sends visitors to `/free-estimate/`.

