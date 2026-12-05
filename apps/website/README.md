# The public website

Plain pages for www.prospray.net, built ahead of time by one Node script. There is nothing to install:
no framework and no packages, so a page is one file with its style sheet inside it and one small script.

```bash
node build.mjs --preview --serve   # build, then open http://localhost:4321/site-preview/
```

```bash
node check.mjs                     # the checks CI runs (pnpm test)
```

```bash
node old-domain.mjs                # the redirect rules for prospraylawns.com, for launch day
```

## Where things are

| | |
|---|---|
| `src/pages/*.mjs` | One file per page (or group of pages). The wording lives here. |
| `src/service.mjs` | The shape every service page shares. |
| `src/parts.mjs` | The request form, photos, questions, cards. |
| `src/layout.mjs` | Header, menu, footer, bottom bar, and what Google is told about the business. |
| `src/styles.css`, `src/app.js` | The one style sheet and the one script. |
| `src/site.mjs` | The company facts used when Crewdesk has not been asked. |
| `src/legal/` | The privacy policy and terms. |
| `public/` | Logo and icons. Photos go in `public/photos/`. |

## Facts come from Crewdesk

Phone, address, hours, towns served, the customer login link, the open-or-waiting-list switch and the open
jobs are kept in Crewdesk (Marketing → Website, Company info, Hiring). The build asks Crewdesk for them, and
each page asks again for the switch, the Text button and the jobs, so those change without a rebuild.

## The preview

Crewdesk serves the preview build at `/site-preview/`, hidden from search engines, and rebuilds it with its
own facts when the Website settings are saved (`apps/api/src/lib/sitePreview.ts`).

In the preview, a fact that came from the old site or was newly written is highlighted (`confirm()` in a
page), and a photo that has not arrived is a striped box (`photo()`). `/site-preview/review/` lists them all.

## Going live

`node build.mjs` builds the live site into `dist/`. It stops while any fact or photo is still outstanding:

- a fact is settled by taking `confirm(ctx, …)` off the sentence once the owner has agreed it (or changed it);
- a photo is settled by saving it as `public/photos/<the file name on the review page>`, at the size listed.

The address of the site (`SITE.url`) and the analytics ID are in `src/site.mjs`.
