# Golf Coach v1.0.1 — Beginner swing studio

> v1.0.1 is an audit and bug-fix release. See the changelog in docs/DEVELOPER_GUIDE_v1.0.1.md.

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

**Overlays:** swing plane, spine/shoulder/hip lines, angle labels, club and hand path, address ghost, head circle and alignment sticks.

**Other options:** right- or left-handed golfer, spoken coach, reduced motion, keyboard shortcuts and install as an app (PWA).

## Files

```
index.html                         entry point (CSP-locked)
golfcoach_sw_v1.0.1.js             offline service worker
manifest.webmanifest
assets/golfcoach_engine_v1.0.1.js  swing engine + renderer (also loadable in Node for tests)
assets/golfcoach_data_v1.0.1.js    coaching content
assets/golfcoach_app_v1.0.1.js     UI controller
assets/golfcoach_v1.0.1.css        styles
assets/golfcoach_icon_v1.0.1.svg   icon
docs/USER_GUIDE_v1.0.1.md
docs/DEVELOPER_GUIDE_v1.0.1.md
```

## Run locally

```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

## Deploy

GitHub Pages → *Deploy from a branch* → `main` / `(root)`.

## Disclaimer

This is virtual practice and not a replacement for a qualified golf professional. The angles shown are typical teaching ranges, not absolute rules. The pro principles are paraphrased from the books named with them. All progress data stays in your browser's localStorage.
