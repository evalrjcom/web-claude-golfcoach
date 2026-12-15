# Golf Coach v1.0.0 — Developer Guide

## Architecture
The app is static and has no build step. Script load order is: engine, then data, then app.

- **`assets/golfcoach_engine_v1.0.0.js`** (`window.GolfEngine`, or `module.exports` in Node)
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
- **`assets/golfcoach_data_v1.0.0.js`** (`window.GolfData`): frozen content (phases, pros, specs, grip, posture, drills, faults, plan, quiz).
- **`assets/golfcoach_app_v1.0.0.js`**: controller.
  - The rAF loop runs only while playing, while tempo practice is on, or while the camera is tweening.
  - Panels for the seven tabs are built with `h()`, a DOM builder that only uses textContent.
  - The tempo trainer schedules tones on the Web Audio clock with 200 ms lookahead, and animation time is derived from the same clock.

## Testing
```bash
node -e "const G=require('./assets/golfcoach_engine_v1.0.0.js'); const e=G.createEngine().set({club:'driver'}); console.log(e.tempoRatio(), e.measure(e.poseAt(0)))"
python3 -m http.server 8000
```
Headless Chrome / Playwright screenshots of each tab at 1400×900 and 390×844 were used to verify v1.0.0, with zero console errors.

## Security model
- The CSP meta tag allows only `'self'` for scripts and styles. There is no inline script or style attribute: style changes go through CSSOM only. `object-src 'none'`, `base-uri 'none'` and `form-action 'none'` are set.
- No `innerHTML`, `eval` or `Function` anywhere. All user text, such as practice notes, is rendered with `textContent`.
- localStorage and imported backups go through `sanitizeStore`, which applies:
  - a type whitelist
  - date, minutes and focus validation
  - a 500-character limit on notes
  - a maximum of 1,000 log entries
  - a 512 KB import limit and 600 KB stored-data limit
- The service worker caches only same-origin GET requests. Navigation is network-first, and versioned assets are cache-first. Caches from older versions are deleted on activate.
- No third-party requests, fonts, analytics or trackers.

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
