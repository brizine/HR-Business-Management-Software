# Phone app updates

The phone app gets most changes **over the air**: new and changed screens reach phones on their own,
without a new build in the App Store or Google Play and without anyone installing anything.

## What happens on its own

1. A change to the phone app's code is pushed to `main`.
2. GitHub runs the tests. If they pass, the website is updated as always.
3. Once the website is running the new code, the same GitHub run sends the phone app's change to
   Expo's update service (the job called **app-update**).
4. Phones pick it up:
   - **Opened from closed:** the app downloads the update in the background and uses it the next
     time it's opened.
   - **Left open:** each time someone comes back to the app (at most every 15 minutes) it looks
     again. When an update has been downloaded, a blue **Update** button shows in the top bar. Tap it
     and the app restarts on the new version in a few seconds.
   - **More tab:** the bottom of the page shows the version and when it was last updated, with
     **Check for updates** to look right now.

The website always goes first, so a phone never gets a screen before the server it talks to is ready.

If the push didn't touch the phone app (`apps/mobile` or `packages/shared`), nothing is sent.

## Switching it on (once)

Until both of these are done, everything works as before and nothing is sent to phones.

**1. Put out one new build of the app.** Updates only reach builds that were made with updates
switched on, and version 1.1.0 is the first. On a computer signed in to Expo (`eas login`):

```bash
cd apps/mobile
```

```bash
eas build --platform all --profile production
```

```bash
eas submit --platform all --profile production
```

Release it in App Store Connect and the Play Console as usual. (For an Android file to install by
hand, use `--profile preview` instead; it takes the same updates.)

**2. Let GitHub publish updates for you.**

1. Sign in at expo.dev and open **Account settings → Access tokens**
   (https://expo.dev/settings/access-tokens). Create a token, name it "GitHub", and copy it.
2. On GitHub open the repository's **Settings → Secrets and variables → Actions → New repository
   secret** (https://github.com/brizine/HR-Business-Management-Software/settings/secrets/actions/new).
   Name it exactly `EXPO_TOKEN`, paste the token and save.

The token lets its holder publish updates to your app, so paste it only into that GitHub box: not in
chat, email or a file.

To send the first update without waiting for the next change: GitHub → **Actions → CI → Run
workflow**.

Expo's free plan includes updates and should cover a crew this size; the allowance is counted per
phone that downloads an update in a month (https://expo.dev/pricing).

## When a store build is still needed

An update can change screens. It cannot change what is compiled into the installed app:

- a new native library (anything that needs the camera, sensors, files and so on in a new way),
- permissions, the app's name, icon or splash screen, or any other setting in `apps/mobile/app.json`,
- a newer Expo or React Native.

Sending screens that expect native code a phone doesn't have would crash the app, so the checks
refuse it: when a native part changes, `pnpm typecheck` fails until the **version** in
`apps/mobile/app.json` is raised (1.1.0 → 1.2.0). Phones only take updates made for their own
version, so the change then waits for the new build instead of going to phones that can't run it.

After a version is raised:

1. Build and submit as in step 1 above.
2. Phones still on the old version keep working with the screens they have, but **get no more
   updates** until they install the new build. Ask the crew to update from the store.

## Version 1.2.0: the store version (approved, merged into `main`)

Everything that needed a store build was gathered on the `store-1.2.0` branch so it went to the stores once.
Apple approved 1.2.0 on December 22, 2026, and the branch was merged into `main` the same day: from then on every
update goes to 1.2.0. Phones and tablets still on 1.1.0 keep working with the screens they have but get no more
updates until they install 1.2.0 (App Store; on Android, the closed test build until Google Play allows a public
release). New store builds are made from `main`.

**What's in it** (all in `apps/mobile/app.json` and two new native libraries):

1. **iPad and rotation.** `supportsTablet: true` and `orientation: default`: on an iPad the app fills the
   screen (no more iPhone-sized window) and turns with the device, on iPads and Android tablets. The
   tablet layouts (side rail, two panes) already ship in the screens.
2. **A map on Today** (`react-native-maps`): today's stops as numbered pins, with where you are. On a phone
   it's folded away under **Map of today's stops**; on a tablet it sits above the stop list. iPhones and iPads
   draw it with Apple Maps (no key). Android shows no map until a Google Maps key is added (below).
3. **Photo location.** A work order photo taken with the camera while clocked in carries the phone's position,
   and the office sees how far that is from the property's pin. The app decides by its installed version
   (`PHOTO_LOCATION_FROM_VERSION` in `packages/shared/src/photoQueue.ts`), so nothing else changes. The location
   and camera wording in the permission prompts now says so:

   > ProSpray records your location when you clock in and out, and every few minutes while you are clocked
   > in with the app open, to verify job-site attendance, and saves where each work order photo was taken
   > while you are clocked in. It is not recorded when you are off the clock.

   > ProSpray uses the camera to photograph your work on a work order, to scan QR labels on vehicles and
   > equipment, and to photograph documents, fuel receipts and your profile photo.

4. **Stripe's card-entry package** (`@stripe/stripe-react-native`), for typing a new card in stage 4 of the
   app plan. It does nothing until that screen is added (over the air, after 1.2.0).

5. **Stripe's iPhone code through CocoaPods** (`apps/mobile/plugins/withStripeCocoaPods.js`): Stripe's package
   otherwise fetches its iOS SDK through Swift Package Manager, which needs the app built with dynamic frameworks,
   and the first 1.2.0 build stopped at "Install pods". The plugin adds Stripe's own `$StripeDisableSPM = true` to
   the Podfile.

`apps/mobile/native-parts.json` records these for 1.2.0, so `pnpm typecheck` passes.

### iPhone and iPad (App Store)

On a computer signed in to Expo (`eas login`), with the repository cloned:

```bash
git fetch origin && git switch main && git pull
```

```bash
pnpm install
```

```bash
cd apps/mobile
```

```bash
eas build --platform ios --profile production --auto-submit
```

The build takes about 20–40 minutes on Expo's servers and then goes to App Store Connect (TestFlight) on its
own. Then, in App Store Connect:

1. Add version **1.2.0**, choose the new build, and paste **What's New** from
   [App Store submission](app-store-submission.md#version-120-iphone-and-ipad).
2. Add at least one **13-inch iPad** screenshot (2064 × 2752 portrait or 2752 × 2064 landscape; 2048 × 2732
   also works). Apple asks for it now that the app runs on iPads.
3. Update the review notes (the same page has the new paragraph) and **Submit for Review**.
4. Done for 1.2.0: approved December 22, 2026, and `store-1.2.0` merged into `main`, so updates now go to
   1.2.0. Ask the crew to update from the App Store; until they do, their app keeps working but gets no more
   updates.

### Android (Google Play, first release)

1. **Play Console:** create the app (name ProSpray, package `net.prospray.crewdesk`) if it isn't there yet,
   and fill in the store listing, content rating, data safety (same answers as Apple's App Privacy) and the
   privacy policy link.
2. **The account is a personal one**, so Google asks for a closed test first: at least 12 testers opted in for
   14 days in a row before the app can be released to everyone (production). Start it as soon as there's a
   build; the 14 days don't begin until 12 people have joined.
   - Play Console → Testing → **Closed testing** → create a track, and add the testers' Google account emails
     (or a Google Group with them in it). Crew members with Android phones are the best testers; anyone with a
     Google account can join.
   - Send them the track's opt-in link. They tap **Become a tester**, then install ProSpray from the Play Store
     link on the same page. They need to stay opted in for the whole 14 days.
   - After 14 days, Play Console → Dashboard → **Apply for production**. Google asks a few questions about the
     test (who tested, what feedback came in, what changed); answer from the crew's use of it.
3. **Build:** from `apps/mobile` on the same branch:

   ```bash
   eas build --platform android --profile production
   ```

4. **Upload:** `eas submit --platform android --profile production` puts it on the closed testing track
   (`alpha`) as a draft (see `eas.json`); roll it out to the testers in Play Console. It needs a Google service
   account key added to Expo first (Expo walks through it when you run the command). If Play refuses the first
   one, upload the `.aab` by hand in Play Console → Testing → Closed testing, and use `eas submit` after that.
5. **Push notifications on Android** need Firebase's FCM V1 service account key in Expo (expo.dev → the
   project → Credentials → Android). `google-services.json` is already in the app.
6. **The map on Android** needs a Google Maps key (a Google Cloud project with billing on; map use in apps is
   listed as unlimited and free). Restrict it to Android apps with package `net.prospray.crewdesk` and the
   signing key's SHA-1 (expo.dev → Credentials shows it), and add it to `app.json` under
   `android.config.googleMaps.apiKey` before the Android build. Without it, Android shows Today without the
   map and each address still opens directions.

**Not in this list:** sending photos while the app is closed. Photos taken with no signal wait on the
phone and go up when the app is next open with a signal, which needs nothing new. Sending them with the
app closed would need a background-task library added to the build; add it here if that is ever wanted.

## Store build button

A store build can be started from the browser instead of a computer: GitHub → **Actions** → **Store build** →
**Run workflow** (https://github.com/brizine/HR-Business-Management-Software/actions/workflows/store-build.yml).

- **Which app to build:** iPhone and iPad, Android, or Both.
- **Build from this branch:** `main` (1.2.0 was built from `store-1.2.0`, now merged into `main`).
- **Send it to the store when it's built:** ticked, iPhone/iPad goes to App Store Connect (TestFlight) and Android
  to Google Play's closed test as a draft. Nothing reaches the crew until it's released there.
- **Don't build: send the newest finished build:** for when a build finished but sending it didn't happen. It sends
  the newest finished build of the chosen app to its store, without building again (and without using a build).
- **Don't build: send the branch's screens as an update:** sends the branch's screen changes over the air to installed
  copies of **its** version only, without using a build. `main`'s own updates already go out after each push, so
  this is for a branch on another version, such as a future store branch while its build is in TestFlight. Phones on another
  version don't take it, so 1.1.0 phones are untouched. Run it once the website runs the server side of the change.
- **Expo build ID** (with "Don't build"): sends that one build instead of the newest. A build that isn't finished
  is only reported (its status, Expo's error and, for a failed build, the last lines of the step that failed), and
  with "Send it to the store" unticked a finished one is only checked too. Use that to look at a build that was
  started with sending ticked: it's already on its way to the store, and App Store Connect refuses the same build twice.

It checks the version matches the native parts, starts the build on Expo's servers (it uses the `EXPO_TOKEN`
secret, the same one the updates use) and finishes in a minute or two with a link to each build on expo.dev; the
build itself takes about 20–40 minutes there. Expo's free plan includes a limited number of store builds a month
(https://expo.dev/pricing).

Two things it can't do on its own, once each:

- **Android's signing key** has to be made the first time, from a computer signed in to Expo: in `apps/mobile`,
  `npx eas-cli credentials --platform android` → Keystore → Set up a new keystore. Expo won't make one in a run
  nobody is watching, and the run says so if it's missing.
- **The App Store app's ID** (`ascAppId` under `submit.production.ios` in `apps/mobile/eas.json`): sending from a
  run nobody is watching needs it. It's the **Apple ID** number on App Store Connect → the app → **App Information**.
- **Sending to the stores** uses the App Store Connect API key and the Google service account key kept in Expo.
  If one isn't there, the build still finishes; send it from a computer with `eas submit --platform ios --latest`
  (or `android`), which asks for what's missing and keeps it for next time.

## Seeing what was sent

- **GitHub → Actions → the run → Summary** says "Sent to phones" or why not (no token yet, nothing
  changed for the phone app, and so on).
- **expo.dev → the project → Updates** lists every update that was sent.
- The `phone-app` branch on GitHub points at the commit phones have, the way `production` points at
  the commit the website runs.
- On a phone: **More** tab, bottom of the page.

## Taking back a bad update

Fix or revert the change on `main`; the fix goes out like any other update, usually within about
15 minutes of the push.

To take it back at once, from a computer signed in to Expo:

```bash
cd apps/mobile
```

```bash
eas update:rollback
```

It asks which update to undo and puts the one before it back. (If an update ever stops the app from
opening, the app itself goes back to the last version that worked.)

## For developers

| What | Where |
|---|---|
| Update address, version rule | `apps/mobile/app.json` (`updates.url`, `runtimeVersion: appVersion`) |
| Channel (`production` for both build profiles) | `apps/mobile/eas.json` |
| Looking for updates, the Update button, the version line | `apps/mobile/lib/updates.tsx` |
| Native-parts check and its record | `scripts/app-native.mjs`, `apps/mobile/native-parts.json` |
| Plan / wait for the website / publish | `scripts/app-update.mjs`, the `app-update` job in `.github/workflows/ci.yml` |
| "Which code is live?" | `GET /api/health` → `build` (`apps/api/src/lib/source-stamp.ts`) |

- The update is bundled with the API address from `eas.json`, the same one store builds use.
- `node scripts/app-native.mjs --record` rewrites the record; it refuses while the native parts have
  changed and the version hasn't.
- The publishing tool's version is pinned in `scripts/app-update.mjs` (`EAS_CLI`). Raise it on
  purpose, after reading its release notes.
- Updates are off in Expo Go, development builds and the browser preview, so the Update button and
  **Check for updates** don't show there.
- To try an update on one phone before everyone gets it, give a build profile its own `channel` in
  `eas.json` and publish to it by hand: `eas update --channel <name> --message "…"`.
