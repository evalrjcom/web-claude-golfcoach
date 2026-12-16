# Golf Coach v1.0.5 — User Guide

## 1. The stage
- **Play / Pause** (Space) runs the animation. **⏮ / ⏭** (← / →) jump between swing positions. **◀ / ▶** (`,` / `.`) step one frame. You can also drag the scrubber.
- **Speed:** 0.1× is best for studying positions, and 1× shows real swing speed.
- **Cameras:** Face-on (1), Down-the-line (2), ¾ (3) and Overhead (4). Drag to orbit, and zoom with **Ctrl/⌘ + scroll**, a trackpad pinch, or a two-finger pinch on touch screens. A plain scroll wheel scrolls the page. Double-click resets the view. On phones, vertical swipes over the stage scroll the page and sideways drags orbit.
- **HUD:** shows measurements from the animated golfer: spine forward bend, side tilt, hip and shoulder turn, X-factor (shoulder turn minus hip turn), lead-knee flex, the angle between the lead arm and the shaft, shaft lean, lead-side weight and tempo ratio. On phones, tap the position label to show or hide it.
- **Overlays** are in *Training setup*: swing plane (P), spine lines, angle labels, club and hand path (T), address ghost (G), head circle and alignment sticks.
- **Golfer:** you can switch to a left-handed golfer, which mirrors the whole scene.

## 2. Reading the animation (teaching layer)
- **Guided playback** is on by default. The golfer stops at each P-position for about 1.4 s, and a caption shows the position's one-line cue. The downswing through impact plays at 30% speed (a *Slow motion* badge appears) because in real time it lasts only about a quarter of a second. Turn this off in *Training setup* for a continuous swing.
- **Gold glow:** the body part to watch in the current stretch of the swing (spine and knees at address, shoulders in the takeaway, wrists at P3, hips leading the downswing, hands at delivery and impact, and so on).
- **Arrows:** green for the hands, blue ring for the hips, green ring for the shoulders, gold along the ground for weight. They show the direction of motion right now; if there's no arrow, that part isn't moving. The shoulder ring tilts with your spine because the shoulders turn around the bent spine.
- **Foot pads:** the size and colour of each pad, from cool to hot, show how much of your weight that foot carries, with the percentage beside it.
- **Top-view dial** (bottom left): hip line (blue) and shoulder line (green) seen from above, against the dashed target line. The gap between the two lines is the X-factor.
- **Club blur, impact ring, divot spray and ball tracer:** club speed, the moment of contact, ball-then-turf contact for irons, and the ball's flight.
- Keyboard: **M** toggles the motion cues. Every element can be switched off individually, and *Reduced motion* removes the blur, flash, tracer and pulsing.

## 3. Learning path
1. **Setup tab:** learn the grip and the posture routine, then compare each club's spec column with the model column.
2. **Learn tab:** step from P1 to P10 at 0.1× and read the checkpoints for each position. Turn on *Spoken coach* if you want the cues read out.
3. **Drills tab:** start with the Rookie drills. *Watch demo* loads the right club, swing and camera.
4. **Tempo tab:** start at 30/10 and move toward 24/8 as your contact improves. Use 2:1 for putts. When you press Start, three soft ticks count you in before the first swing.
5. **Faults tab:** pick your most common miss, then do its linked drills.
6. **Plan tab:** follow the 4-week plan and log every session.
7. **Challenge tab:** check that you can recognise each position and know the setup numbers.

## 4. Swing positions (P-system)
| P | Position | Key checkpoint |
|---|---|---|
| P1 | Address | Hip hinge about 35–40°, knees flexed about 20–25°, ball placed for the club |
| P2 | Takeaway | Shaft parallel to the ground and the target line, toe up |
| P3 | Lead arm parallel | Lead arm and shaft form an L |
| P4 | Top | Shoulders turned about 90°, hips about 45° |
| P5 | Downswing, lead arm parallel | Lower body leads and the wrist angle is kept |
| P6 | Delivery | Shaft parallel to the ground, hands ahead |
| P7 | Impact | Hands ahead of the ball, hips open, ball struck before the turf |
| P8 | Release | Both arms extended, toe up |
| P9 | Trail arm parallel | Mirror of P3 |
| P10 | Finish | Balanced, facing the target, held for a three-count |

## 5. Your data
Plan checkboxes, the practice log, best scores and settings are stored only in this browser, in IndexedDB. Data from v1.0.0 and v1.0.1 moves across automatically the first time you open v1.0.2. **Export backup** downloads a JSON file. **Import backup** restores one: the file is checked and limited to 512 KB, and it replaces your current data after you confirm.

When you save a drill to your log without running its timer, the log uses the drill's suggested minutes. If you ran the timer for at least 30 seconds, it logs the time you actually practised. Sessions can't be dated in the future.

The practice log shows 60 sessions at a time; use **Show more** to reach older ones.

## 6. Screen stays on
While tempo practice or a drill timer is running, the app asks the browser to keep the screen awake (Screen Wake Lock). The screen sleeps normally again when you stop. Browsers without Wake Lock just ignore this.

## 7. Safety
This app is practice support, not a substitute for a golf professional. Warm up first, use a swing speed you can control, and stop if anything hurts. When tempo practice is on, keep the volume low and stay aware of the people around you.
