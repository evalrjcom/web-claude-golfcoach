# Golf Coach v1.0.5 — Developer Guide

## Architecture
The app is static and has no build step. Script load order is: engine, then contentkit, then app. Boot is asynchronous: the content JSON and the IndexedDB state load in parallel, then `startApp()` builds the UI.

- **`assets/golfcoach_engine_v1.0.5.js`** (`window.GolfEngine`, or `module.exports` in Node)
  - World frame for a right-handed golfer: +x points to the target, +y is up, +z points from the golfer toward the ball. Units are metres.
  - `CLUBS` holds one setup per club: length, lie, address lie (`addrLie`), stance, ball x, hands z, address and impact shaft lean, spine bend and tilt, pelvis offsets and weight spec.
  - Keyframes: `FULL_KEYS` (P1–P10), `CHIP_KEYS` and `PUTT_KEYS`. Each key sets these channels:
    - hand position
    - shaft direction
    - face hint
    - pelvis turn and position
    - thorax turn about the spine
    - forward bend
    - side tilt
    - trail-heel lift
    - gaze
  - Address and impact hands are solved from the ball, lie and lean (`makeSetup`), so the clubhead always reaches the ball at P1 and P7.
  - `straightenKeys` moves the hands onto the lead arm's reach sphere (`ARM_REACH`) for keys marked `straight`, which keeps the lead arm extended.
  - The ¾ swing and the half (9-to-3) swing are built by sampling the full-swing timeline.
  - Interpolation is C1 Hermite per channel. `stop` keys get zero tangents (address, top, finish).
  - A tempo override scales the backswing and downswing segment groups on their own, so the ratio comes out exact.
  - Pose solving:
    - Forward kinematics for the pelvis and spine. The thorax turns about the bent spine axis using Rodrigues rotation.
    - 2-bone IK for the legs and arms.
    - Scapular protraction (`maxProtract`) for reaches slightly beyond arm length.
  - `measure()` turns a solved pose into coaching metrics. Lead-side weight is a centre-of-mass proxy anchored to each club's address spec.
  - Club and hand paths are precomputed at 240 Hz when the setup is rebuilt, so the path overlay costs O(1) per frame.
  - Renderer: perspective projection with an orbit camera and a painter's sort of capsules, spheres and polygons. It sizes for devicePixelRatio (capped at 2) and has a left-handed mirror.
- **`assets/golfcoach_content_v1.0.5.json`**: coaching content. **`assets/golfcoach_contentkit_v1.0.5.js`** (`window.GolfContent`, or `module.exports` in Node) loads it with a 10 s timeout and a 2 MB limit, then validates it:
  - Missing sections are fatal; the app shows an error card with a Retry button.
  - Invalid entries are dropped with console warnings.
  - Cross-references are checked: faults to drill ids, phases to pro ids, and presets to club, swing and camera.
  - Keys are copied from a whitelist (safe against prototype pollution), and the result is deep-frozen.
- **`assets/golfcoach_render_worker_v1.0.5.js`**: the page transfers `#stage` to an OffscreenCanvas. The worker runs its own engine instance, kept in sync through `config` messages sent from `engineSet()`. Frame messages are small and coalesced (latest frame wins) to one draw per worker rAF.
  - If OffscreenCanvas or workers are missing, the page draws on the main thread instead.
  - A worker error swaps in a fresh `<canvas>` (a transferred canvas can never get a 2D context again) and rebinds the listeners.
  - `?noworker` forces the main-thread path.
- **`assets/golfcoach_app_v1.0.5.js`**: controller.
  - The rAF loop runs only while playing, while tempo practice is on, or while the camera is tweening.
  - Panels for the seven tabs are built with `h()`, a DOM builder that only uses textContent.
  - The tempo trainer schedules tones on the Web Audio clock with 200 ms lookahead, and animation time is derived from the same clock.

## Storage
IndexedDB database `golfcoach`, object store `kv`, key `state`:
- Writes are debounced by 300 ms and use a detached snapshot.
- Pending writes are flushed on `pagehide` and when the tab is hidden.
- A quota error shows one toast.
- On first run, data from the legacy localStorage key `golfcoach.v1` is migrated and then removed.
- Fallbacks: localStorage, then memory only. `GolfCoachDebug.storage` shows which backend is active.

## Wake Lock
`wake.hold()` and `wake.release()` keep a reference count, used by tempo practice and drill timers. The lock is re-acquired when the tab becomes visible again. A request still in flight is released if nobody wants the lock any more.

## Editing content (coaches)
All fields are strings of at most 800 characters unless noted.

| Section | Required fields | Rules |
|---|---|---|
| `DRILLS[]` | `id name cat level mins reps goal setup steps[] cue check preset` | `id` matches `^[a-z0-9_-]{1,32}$` and is unique. `cat` is one of Setup, Full swing, Short game or Putting. `level` is Rookie, Club or Pro. `mins` is 1–240. `preset` has `club` (an engine club id), `swing` (an engine swing id), `cam` (face, dtl, three or top) and optional `phase` 0–9, plus optional overlay booleans |
| `FAULTS[]` | `id name see causes[] fix[] drills[] preset` | Unknown drill ids are removed |
| `PHASES{P1..}` | `title cue checks[]` plus optional `tip mistake pro` | `pro` must be a key in `PROS` |
| `PROS{id}` | `who source idea apply` | Paraphrase only. No direct quotations |
| `SPECS{clubId}` | `stance ball weight tilt bend knee leanA leanI hands strike thought` | One entry per engine club |
| `QUIZ[]` | `q a[2..6] c` | `c` is the index of the correct answer. At least 4 questions |
| `PLAN[]` | `week(1–9) theme sessions[{name, tasks[]}]` | At most 10 sessions per week and 10 tasks per session |

## Testing
```bash
node tests/golfcoach_test_v1.0.5.js   # unit checks (see changelog); the CI runs the same script before every deploy
python3 -m http.server 8000
```
The engine's `_test` export includes `solveSetup` and `handGap` for posture experiments.

## CI / deploy
`.github/workflows/golfcoach_ci_pages_v1.0.5.yml`:
1. A `test` job runs on Node 20 and executes the checks plus `node --check` on every script.
2. If the tests pass on `main`, a `deploy` job copies only the runtime files into `_site` and publishes them with `deploy-pages@v4`.
3. Set the Pages source to **GitHub Actions** once.
Headless Chrome / Playwright screenshots of each tab at 1400×900 and 390×844 were used to verify v1.0.3, with zero console errors.

## Security model
- The CSP meta tag allows only `'self'` for scripts and styles. There is no inline script or style attribute: style changes go through CSSOM only. `object-src 'none'`, `base-uri 'none'` and `form-action 'none'` are set.
- No `innerHTML`, `eval` or `Function` anywhere. All user text, such as practice notes, is rendered with `textContent`.
- Stored state (IndexedDB, legacy localStorage) and imported backups go through `sanitizeStore`, which applies:
  - a type whitelist
  - date, minutes and focus validation
  - a 500-character limit on notes
  - a maximum of 1,000 log entries
  - a 512 KB import limit and 600 KB stored-data limit
- The service worker caches only same-origin GET requests. Navigation is network-first, and versioned assets are cache-first. Caches from older versions are deleted on activate.
- No third-party requests, fonts, analytics or trackers. The only fetch is the same-origin content JSON (`connect-src 'self'`). The worker loads from `'self'` (`worker-src 'self'`), and it whitelists overlay flags and number-checks every message field.

## Versioning
Every versioned name changes together on a release:
- asset filenames (`golfcoach_*_vX.Y.Z`)
- `VERSION` / `APP_VERSION` constants
- file header comments
- the `<title>` and footer
- the SW `CACHE` name and its `ASSETS` list
- the manifest name
- the README heading
- the guide filenames and their headings

Search for the old version string before tagging a release.

## Teaching layer (v1.0.3)
`engine.fx(t)` builds one bundle per frame. It is used by both the worker and the main-thread renderer, and costs about 20 µs.

| Field | Meaning |
|---|---|
| `P`, `m` | pose and metrics now |
| `Pn`, `mn` | the same 70 ms ahead (motion arrows are drawn from the difference, so still moments show none) |
| `seg`, `keyId` | current segment and its start key |
| `focus` | parts to highlight, from `FOCUS[keyId]` |
| `segDW` | lead-weight change across the whole segment, from `keyLead[]` precomputed at rebuild; the weight arrow shows only when the frame trend agrees with it |
| `impactAge` | time since impact |
| `tracer` | 29 sampled ball positions |
| `slowZone` | true from the top through the segment after impact |

The renderer adds these teaching elements:
- focus glow
- motion arrows (hands vector, hip ring around vertical, shoulder ring in the spine-perpendicular plane, ground weight arrow)
- foot-pressure pads
- top-view dial inset
- club blur (only while `moving`)
- impact ring and divot spray
- ball tracer

Each element has its own overlay flag (`cues pressure dial blur tracer`), and the worker accepts these flags by whitelist. Guided playback runs in the app's frame loop:
- It clamps time to the next key and holds there for 1.4 s, with a DOM caption (`aria-live`).
- It plays `slowZone` at 0.3× when the speed is at least 0.25×.
- Manual navigation cancels a hold.

## Changelog

### v1.0.5 (audit suggestions implemented)
- **Pro quiz clock** pauses while the tab is hidden and resumes when it returns (a locked phone no longer loses the round).
- **Browser regression test in CI** (`tests/golfcoach_browser_v1.0.5.js`, Playwright + Chromium): hash and saved-settings hardening, drill-log minutes, future-date guard, import validation, log paging, tempo start/stop, quiz-clock pause, and no page errors or 404s. Run it locally with `CHROME_PATH=/usr/bin/google-chrome` if you prefer an installed Chrome. The deploy job still needs both test steps to pass.
- **One overlay-flag list.** `GolfEngine.OVERLAY_FLAGS` is the only copy; the app's saved settings and the render worker's whitelist derive from it. Adding an overlay now means editing the engine and the checkbox.
- **`favicon.ico`** at the site root (linked, precached, shipped by the workflow), so browsers no longer get a 404.
- **Practice log paging:** 60 entries at a time with a "Show more" button, so older sessions can be reached.
- **Tempo count-in:** three soft ticks (1.5 s) before the first swing on a fresh start. Changing preset while running re-phases at once without a count-in.
- The workflow's display name now carries the current version (it had stayed at v1.0.3).

### v1.0.4 (audit release)
In-code markers: every change is tagged `v1.0.4 FIX`.
- **Prototype keys.** `engine.set({club:'constructor'})`, a saved setting of `toString`, a hash of `#__proto__` or `#constructor` all passed truthy lookups (`CLUBS[id]`, `TABS[name]`). The result was NaN poses (blank stage) or a blank or throwing tab. All lookups now use an own-property check (`hasOwn`), and the engine also requires a string id.
- **Drill log minutes.** `Math.max(1, …) || d.mins` never fell back, so a drill saved without running the timer logged 1 minute. It now logs the drill's suggested minutes, and a timed run of at least 30 s logs the timed minutes.
- **Seven-day window.** The window used `Date.now() - 6 × 24 h`, which can land on the wrong calendar day across a DST change. It now uses `setDate`.
- **Future dates.** The log date input's `max` goes stale if the page stays open past midnight, and an imported backup can hold future dates. Adding a session with a future date is rejected against a fresh "today".
- **Import.** "Backup restored" showed even if the write failed. It now reports the real result.
- **Tempo trainer.** Beeps scheduled up to 200 ms ahead kept sounding after Stop, and doubled when you changed preset while running. Live oscillators are now tracked and silenced.
- Tests: checks added for prototype keys, non-string ids, junk tempo, hostile time values and the own-property lookups.

### v1.0.3 (intuitive animation)
- Added the teaching layer and guided playback described above, with toggles in Training setup, the **M** shortcut and a "How to read the animation" legend on the Learn tab.
- Pressure keyframes now rise toward the lead side through impact as taught (7-iron: P4 28% → P7 82% → P8 94%).
- On phones, the caption replaces the HUD label at the top so it never covers the feet, pads or dial, and the gesture hint hides after the first touch.
- The club and hand path is off by default for new users, because the tracer, blur and arrows now carry the motion. Saved choices are kept.
- Tests: 143 checks, including the fx bundle (tracer only after impact, slow zone, focus lists, still lead-in, downswing hip and weight direction, NaN safety).

### v1.0.2 (implemented the v1.0.1 audit suggestions)
- **Posture geometry.** The hip joints moved 3 cm forward, over the heels. Thighs now start ahead of the joint (`THIGH_FWD`) and use one radius for drawing and measuring. `solveSetup()` uses a damped secant method to solve each club's hand position so the butt-to-thigh gap equals its `gapIn` spec (driver 7 in through chip 3.5 in). The Setup tab shows the measured gap and the shaft angle at address. The long clubs were retuned to a hands-low address so the lead arm hangs straight, and the trail shoulder gets a larger protraction allowance.
- **OffscreenCanvas render worker**, with an automatic main-thread fallback.
- **Ctrl/⌘ + wheel zoom.** A plain wheel scrolls the page, and trackpad pinch still zooms.
- **CI and Pages workflow**, plus a 135-check Node test suite.
- **IndexedDB storage**, with migration from localStorage and a quota warning.
- **Coaching content moved to validated JSON** (`golfcoach_data_*.js` removed).
- **Screen Wake Lock** during tempo practice and drill timers.

### v1.0.1 (audit release)
In-code markers: every change is tagged `v1.0.1 FIX` or `v1.0.1 PERF`.

**Engine**
- Tempo: the full swing was 2.996:1, the ¾ swing 2.88:1 and the half swing 3.04:1. All three are now exactly 3:1.
- Timeline: a collapsed segment (dt≈0) produced NaN tangents. Those tangents are now zero.
- Input safety: NaN time is guarded in `poseAt`, `segmentAt` and `proj`.
- `segmentAt` now uses a float epsilon, so seeking to `keyTime(i)` always reports key `i`.
- Performance: segment lookup uses a binary search, and the renderer measures canvas size only after a ResizeObserver event instead of forcing a layout every frame.

**Controller**
- Quiz integrity: arrow keys, frame step, the scrubber and the transport buttons could move the frozen frame and reveal the answer. They are now locked during a quiz round and during tempo practice.
- Skipping a Phase ID round now resets the streak.
- Tempo: changing the club during practice left a stale cycle period, so the beats drifted away from the animation. Tempo now re-phases on club change.
- Tempo: pressing Play during practice left the animation playing after Stop.
- Tempo: the 150 ms pre-roll produced a negative animation time. It is now clamped.
- Left-handed mode: the Down-the-line and ¾ presets viewed the golfer from the front. They are mirrored now, and the active preset re-aims when handedness changes.
- Import: a backup without a `data` object silently wiped all progress. It is now rejected.
- Log dates: impossible dates (for example 2026-02-31) are rejected.
- The "7 days" total used a UTC date and could be off by one day around midnight.
- Drill saves now share the log's insertion path, so the log stays sorted and capped at 1,000 entries.
- Accessibility: the tab strip supports WAI-ARIA arrow-key navigation (arrow keys used to change the swing phase).
- Hiding the tab also cancels speech.

**CSS**
- On phones the stage used `touch-action: none`, which made the page impossible to scroll by touching the stage. It now uses `pan-y`: vertical swipes scroll the page and horizontal drags orbit the camera.
- Locked controls are shown as disabled.
