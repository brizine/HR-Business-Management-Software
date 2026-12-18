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

## Waiting for the next store version

These are built and tested but do nothing on phones yet, because each needs a line in
`apps/mobile/app.json` that only a store build can change. They are held back on purpose: raising the
version stops ordinary updates reaching the phones still on 1.1.0, so it is done once, when all the app
work that needs a store build is ready.

**1. Photos record where they were taken.** From version 1.2.0 on, a work order photo taken with the
camera while the tech is clocked in carries the phone's position, and the office sees how far that is from
the property's pin. On 1.1.0 nothing is sent: its location message says location is for attendance. The
app decides by its own installed version (`PHOTO_LOCATION_FROM_VERSION` in
`packages/shared/src/photoQueue.ts`), so no code changes when the store version comes out.

When it is time to cut the store version, make these three changes in `apps/mobile/app.json` together:

- `"version"`: `"1.1.0"` → `"1.2.0"`.
- The `expo-location` plugin's `locationWhenInUsePermission` becomes:

  > ProSpray records your location when you clock in and out, and every few minutes while you are clocked
  > in with the app open, to verify job-site attendance, and saves where each work order photo was taken
  > while you are clocked in. It is not recorded when you are off the clock.

- The `cameraPermission` (in both the `expo-camera` and `expo-image-picker` plugins) becomes:

  > ProSpray uses the camera to photograph your work on a work order, to scan QR labels on vehicles and
  > equipment, and to photograph documents, fuel receipts and your profile photo.

  and the `photosPermission` becomes:

  > ProSpray lets you choose a photo to upload, such as a photo of your work, a document, a fuel receipt or
  > your profile photo.

  (The camera wording never mentioned work order photos, though the app has always taken them.)

Then:

```bash
node scripts/app-native.mjs --record
```

and build and submit as in "Switching it on" above. Tell the crew that work order photos now save where
they were taken while they are clocked in; the app's own "Location is required" screen says so too from
1.2.0 on. If the store listings have a privacy section, add photo location there as well.

**Not in this list:** sending photos while the app is closed. Photos taken with no signal wait on the
phone and go up when the app is next open with a signal, which needs nothing new. Sending them with the
app closed would need a background-task library added to the build; add it here if that is ever wanted.

## Store build button

A store build can be started from the browser instead of a computer: GitHub → **Actions** → **Store build** →
**Run workflow** (https://github.com/brizine/HR-Business-Management-Software/actions/workflows/store-build.yml).

- **Which app to build:** iPhone and iPad, Android, or Both.
- **Build from this branch:** `store-1.2.0` for version 1.2.0 (later, `main`).
- **Send it to the store when it's built:** ticked, iPhone/iPad goes to App Store Connect (TestFlight) and Android
  to Google Play's closed test as a draft. Nothing reaches the crew until it's released there.
- **Don't build: send the newest finished build:** for when a build finished but sending it didn't happen. It sends
  the newest finished build of the chosen app to its store, without building again (and without using a build).
- **Don't build: send the branch's screens as an update:** sends the branch's screen changes over the air to installed
  copies of **its** version only (the 1.2.0 build in TestFlight, say), without using a build. Phones on another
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
