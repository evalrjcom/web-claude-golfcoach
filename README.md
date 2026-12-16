# Golf Coach v1.0.5 — Beginner swing studio

> v1.0.5 implements the audit suggestions: Pro quiz clock pauses when hidden, a headless-browser test in CI, one shared overlay-flag list, a favicon, paged practice log and a tempo count-in.
>
> v1.0.4 is an audit release: prototype-key hardening (`#constructor`, saved club `toString`), correct minutes for drills saved without the timer, a DST-safe seven-day window, honest import results, and silent tempo stop. See the Developer Guide changelog.
>
> v1.0.3 adds a teaching layer to the animation: guided playback with a caption at each position, slow motion through impact, motion arrows, highlighted body parts, foot-pressure pads, a top-view rotation dial, club blur, an impact flash and a ball tracer.
>
> v1.0.2 added an OffscreenCanvas render worker, IndexedDB storage, JSON coaching content, a CI and Pages pipeline, Screen Wake Lock, Ctrl/⌘+scroll zoom, and an address posture solved to the hand-gap spec. See the changelog in docs/DEVELOPER_GUIDE_v1.0.5.md.

**Live app:** https://evalrjcom.github.io/web-claude-golfcoach/

An animated golf coach for beginners that runs entirely in the browser. A 3D golfer (forward/inverse kinematics on Canvas 2D) demonstrates the swing position by position (P1–P10). Next to it, a coaching panel lists checkpoints, coach tips, common mistakes and principles from well-known golf teachers.

The app has no build step and no dependencies, and it makes no network requests. It works offline after the first visit.

## Features

| Tab | What it does |
|---|---|
| **01 Learn** | P1–P10 swing positions with checkpoints, tips, mistakes and a Pro Corner (Hogan, Penick, Nicklaus, Pelz, Novosel, Bobby Jones, Ernest Jones, Armour) |
| **02 Setup** | Stance and form specs for Driver, 3-Wood, Hybrid, 7-Iron, Wedge, Chip and Putter. Each target range sits beside the value measured live from the model (spine bend, tilt, knee flex, shaft lean, weight, ball position). Also has an overhead stance map, a grip guide and a posture routine |
| **03 Drills** | 15 drills from professional teaching (alignment rails, 9-to-3, pump, headcover gate, line drill, putting gate, ladder and more). Each one has a stage demo, a rep counter and a timer, and you can save it to your log |
| **04 Tempo** | Tour Tempo-style trainer: 3:1 full swing (21/7 to 30/10) and 2:1 putting (14/7 to 18/9). Web Audio tones play, and the golfer swings to the same audio clock |
| **05 Faults** | 11 common faults (slice, hook, top, fat, thin, shank, sway, reverse pivot, casting, chicken wing, decelerating putts). Each lists causes, fixes, a "Show me" demo and linked drills |
| **06 Plan** | A 4-week beginner plan with progress tracking, plus a practice log with JSON export and import |
| **07 Challenge** | Phase ID game (Rookie, Club and Pro levels, with streaks and medals) and a 10-question setup quiz |

**Stage:** play, pause, frame step and scrub. Speeds are 0.1×, 0.25×, 0.5× and 1×. Cameras are face-on, down-the-line, ¾ and overhead, and you can drag to orbit or pinch to zoom.

**Teaching layer (on by default):**
- Guided playback pauses on every position with a caption, and slows the downswing so you can follow it.
- Arrows show where the hands, hips, shoulders and weight are moving.
- A gold glow marks the body part to watch.
- Pads under the feet show foot pressure.
- A top-view dial shows hip and shoulder rotation.
- Club blur, an impact ring with divot, and a ball tracer show speed, the strike and the ball's flight.

**Overlays:** swing plane, spine/shoulder/hip lines, angle labels, club and hand path, address ghost, head circle and alignment sticks.

**Other options:** right- or left-handed golfer, spoken coach, reduced motion, keyboard shortcuts and install as an app (PWA).

## Files

```
index.html                         entry point (CSP-locked)
golfcoach_sw_v1.0.5.js             offline service worker
manifest.webmanifest
assets/golfcoach_engine_v1.0.5.js         swing engine + renderer (browser, worker and Node)
assets/golfcoach_render_worker_v1.0.5.js  OffscreenCanvas render worker
assets/golfcoach_content_v1.0.5.json      coaching content (edit this to add drills etc.)
assets/golfcoach_contentkit_v1.0.5.js     content loader + validator
assets/golfcoach_app_v1.0.5.js            UI controller
tests/golfcoach_test_v1.0.5.js            CI unit checks (node, no deps)
tests/golfcoach_browser_v1.0.5.js         CI browser checks (Playwright)
favicon.ico                               site icon
.github/workflows/golfcoach_ci_pages_v1.0.5.yml  test → deploy to Pages
assets/golfcoach_v1.0.5.css        styles
assets/golfcoach_icon_v1.0.5.svg   icon
docs/USER_GUIDE_v1.0.5.md
docs/DEVELOPER_GUIDE_v1.0.5.md
```

## Run locally

```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

## Deploy

Recommended: **Settings → Pages → Source: GitHub Actions**. The workflow `golfcoach_ci_pages_v1.0.5.yml` runs the tests on every push and deploys only when they pass.

Alternative with no CI gate: *Deploy from a branch* → `main` / `(root)`.

## Test

```bash
node tests/golfcoach_test_v1.0.5.js
```

The script checks that versions agree, that every referenced asset exists, that the content validates, and that every club and swing meets these engine invariants:
- exact tempo ratio
- clubhead reaches the ball at impact
- address hand gap matches the spec
- no NaN frames
- arm stretch within limits

## Editing coaching content

Edit `assets/golfcoach_content_v1.0.5.json`, then run the test script. Invalid entries are listed and dropped instead of breaking the app. The field rules are in the Developer Guide.

## Disclaimer

This is virtual practice and not a replacement for a qualified golf professional. The angles shown are typical teaching ranges, not absolute rules. The pro principles are paraphrased from the books named with them. All progress data stays on your device, in IndexedDB.
