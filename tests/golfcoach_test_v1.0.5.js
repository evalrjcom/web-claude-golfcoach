#!/usr/bin/env node
/*!
 * golfcoach_test_v1.0.5.js — Golf Coach v1.0.5 CI checks (Node ≥ 18, no dependencies)
 * Run: node tests/golfcoach_test_v1.0.5.js   (exit code 1 on any failure)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const VERSION = '1.0.5';
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let fails = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) passes++; else { fails++; console.error('✗ ' + name + (detail ? ' — ' + detail : '')); }
}

const G = require(path.join(ROOT, 'assets/golfcoach_engine_v' + VERSION + '.js'));
const K = require(path.join(ROOT, 'assets/golfcoach_contentkit_v' + VERSION + '.js'));

// ---- 1. versions agree everywhere
check('engine VERSION', G.VERSION === VERSION, G.VERSION);
check('contentkit VERSION', K.VERSION === VERSION, K.VERSION);
check('app APP_VERSION', rd('assets/golfcoach_app_v' + VERSION + '.js').includes("APP_VERSION = '" + VERSION + "'"));
check('SW cache name', rd('golfcoach_sw_v' + VERSION + '.js').includes("'golfcoach-v" + VERSION + "'"));
check('index title', rd('index.html').includes('<title>Golf Coach v' + VERSION));
check('manifest name', JSON.parse(rd('manifest.webmanifest')).name.includes('v' + VERSION));
for (const doc of ['docs/USER_GUIDE_v' + VERSION + '.md', 'docs/DEVELOPER_GUIDE_v' + VERSION + '.md']) {
  check(doc + ' exists + heading', fs.existsSync(path.join(ROOT, doc)) && rd(doc).split('\n')[0].includes('v' + VERSION));
}
check('README heading', rd('README.md').split('\n')[0].includes('v' + VERSION));

// ---- 2. every referenced asset exists (index + SW precache list)
const html = rd('index.html');
const refs = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('http'));
for (const r of refs) check('index ref exists: ' + r, fs.existsSync(path.join(ROOT, r)));
const sw = rd('golfcoach_sw_v' + VERSION + '.js');
const swAssets = [...sw.matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]).filter(Boolean);
for (const a of swAssets) check('SW asset exists: ' + a, fs.existsSync(path.join(ROOT, a)));
check('no innerHTML/eval in app code', !/innerHTML\s*=|\beval\(|new Function\(/.test(rd('assets/golfcoach_app_v' + VERSION + '.js') + rd('assets/golfcoach_engine_v' + VERSION + '.js')));

// ---- 3. content JSON validates with zero errors and zero warnings
const raw = JSON.parse(rd('assets/golfcoach_content_v' + VERSION + '.json'));
const v = K.validate(raw, { clubs: Object.keys(G.CLUBS), swings: Object.keys(G.SWINGS) });
check('content valid', v.ok, v.errors.join('; '));
check('content has no warnings', v.warnings.length === 0, v.warnings.join(' | '));
// validator rejects/drops bad entries
const bad = JSON.parse(JSON.stringify(raw)); bad.DRILLS.push({ id: '__proto__', name: 'x' }); bad.FAULTS[0].drills.push('missing');
const vb = K.validate(bad, { clubs: Object.keys(G.CLUBS), swings: Object.keys(G.SWINGS) });
check('validator drops invalid drill', vb.content.DRILLS.length === raw.DRILLS.length);
check('validator strips unknown drill refs', !vb.content.FAULTS[0].drills.includes('missing'));
check('validator rejects non-object', !K.validate(null).ok);

// ---- 4. engine invariants for every club × swing
const e = G.createEngine();
const finite = (P) => ['hand', 'hosel', 'head', 'pelvis', 'shoulderC'].every((k) => ['x', 'y', 'z'].every((a) => Number.isFinite(P[k][a])));
for (const club of Object.keys(G.CLUBS)) {
  const swings = G.CLUBS[club].kind === 'full' ? ['full', 'three_quarter', 'half'] : [G.CLUBS[club].kind === 'chip' ? 'chip' : 'putt'];
  for (const sw of swings) {
    e.set({ club, swing: sw });
    const tag = club + '/' + sw;
    const want = G.CLUBS[club].kind === 'full' ? 3 : 2;
    check(tag + ' tempo ' + want + ':1', Math.abs(e.tempoRatio().ratio - want) < 0.01, e.tempoRatio().ratio.toFixed(3));
    const Pi = e.poseAt(e.keyTime(e.timeline.impIdx)), b = e.setup.ball;
    const miss = Math.hypot(Pi.hosel.x - b.x, Pi.hosel.z - (b.z - e.club.headLen * 0.5));
    check(tag + ' clubhead reaches ball at impact', miss < 0.035, (miss * 100).toFixed(1) + ' cm');
    if (Number.isFinite(G.CLUBS[club].gapIn)) {
      const gap = e.measure(e.poseAt(0)).handGap / 0.0254;
      check(tag + ' address hand gap ≈ spec', Math.abs(gap - G.CLUBS[club].gapIn) < 0.3, gap.toFixed(2) + ' in');
    }
    let maxStretch = 0, ok = true;
    for (let t = 0; t <= e.duration; t += 1 / 60) {
      const P = e.poseAt(t);
      if (!finite(P)) { ok = false; break; }
      maxStretch = Math.max(maxStretch, P.leadArm.stretch, P.trailArm.stretch);
    }
    check(tag + ' all frames finite', ok);
    check(tag + ' arm stretch < 5 cm', maxStretch < 0.05, (maxStretch * 100).toFixed(1) + ' cm');
    check(tag + ' segmentAt(keyTime(i)) === i', e.keys.every((k, i) => e.segmentAt(e.keyTime(i)) === i));
  }
}
check('NaN time is safe', finite(e.poseAt(NaN)));

// ---- 5. v1.0.3 teaching layer bundle
e.set({ club: 'iron7', swing: 'full' });
const tl = e.timeline;
const fxA = e.fx(e.keyTime(0) - 0.1), fxI = e.fx(tl.t[tl.impIdx] + 0.2), fxD = e.fx(tl.t[tl.topIdx] + 0.05);
check('fx: no tracer before impact', fxA.tracer.length === 0);
check('fx: tracer after impact', fxI.tracer.length > 2 && fxI.tracer.every((p) => Number.isFinite(p.x + p.y + p.z)));
check('fx: downswing is slow-motion zone', fxD.slowZone === true && fxA.slowZone === false);
check('fx: focus list per key', e.keys.every((k, i) => Array.isArray(e.fx(e.keyTime(i)).focus) && e.fx(e.keyTime(i)).focus.length > 0));
check('fx: still during lead-in (no motion)', Math.abs(fxA.mn.hipTurn - fxA.m.hipTurn) < 0.01);
check('fx: hips turning toward target in downswing', fxD.mn.hipTurn < fxD.m.hipTurn);
check('fx: weight moving to lead side in downswing', fxD.mn.leadWeight > fxD.m.leadWeight);
check('fx: NaN-safe', Number.isFinite(e.fx(NaN).m.spineFwd));

// ---- 6. v1.0.4 input hardening
// Prototype keys used to pass `CLUBS[id]` / `SWINGS[id]` and produced NaN poses.
const eh = G.createEngine();
for (const bad of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
  eh.set({ club: bad, swing: bad });
  check('set(' + bad + ') keeps a real club/swing', Object.prototype.hasOwnProperty.call(G.CLUBS, eh.clubId) && Object.prototype.hasOwnProperty.call(G.SWINGS, eh.swingId), eh.clubId + '/' + eh.swingId);
  check('set(' + bad + ') poses stay finite', finite(eh.poseAt(eh.duration * 0.6)));
}
eh.set({ club: 7, swing: {} });
check('set() ignores non-string ids', Object.prototype.hasOwnProperty.call(G.CLUBS, eh.clubId));
for (const tp of [{ back: 0, down: 0 }, { back: -1, down: 1 }, { back: NaN, down: 1 }, { back: 'a', down: {} }, { back: Infinity, down: Infinity }]) {
  eh.set({ club: 'iron7', swing: 'full', tempo: tp });
  check('junk tempo ' + JSON.stringify(tp) + ' → finite duration', Number.isFinite(eh.duration) && eh.duration > 0);
}
for (const tv of [Infinity, -Infinity, 1e9, -1, null, undefined, '5', {}]) check('poseAt(' + String(tv) + ') finite', finite(eh.poseAt(tv)));
const appSrc = rd('assets/golfcoach_app_v' + VERSION + '.js');
check('app: tab lookups use own-property check', !/!?TABS\[[a-zA-Z]+\]/.test(appSrc.replace(/TABS\[name\]\(arg\)/, '')));
check('app: saved club/swing validated with hasOwn', appSrc.includes('hasOwn(G.CLUBS, s.club)') && appSrc.includes('hasOwn(G.SWINGS, s.swing)'));

// ---- 7. v1.0.5 single settings list, favicon, workflow
check('engine exports OVERLAY_FLAGS (12, frozen)', Array.isArray(G.OVERLAY_FLAGS) && G.OVERLAY_FLAGS.length === 12 && Object.isFrozen(G.OVERLAY_FLAGS));
check('app derives SETTING_BOOLS from the engine', appSrc.includes('G.OVERLAY_FLAGS.concat('));
check('worker derives its whitelist from the engine', rd('assets/golfcoach_render_worker_v' + VERSION + '.js').includes('GolfEngine.OVERLAY_FLAGS'));
check('favicon.ico exists and is linked + precached', fs.existsSync(path.join(ROOT, 'favicon.ico')) && html.includes('href="favicon.ico"') && sw.includes('./favicon.ico'));
const wf = rd('.github/workflows/golfcoach_ci_pages_v' + VERSION + '.yml');
check('workflow name carries the version', wf.includes('(v' + VERSION + ')'));
check('workflow runs the browser test and ships favicon', wf.includes('golfcoach_browser_v' + VERSION + '.js') && wf.includes('favicon.ico'));
check('browser test file exists', fs.existsSync(path.join(ROOT, 'tests/golfcoach_browser_v' + VERSION + '.js')));
check('app pauses the Pro clock when hidden', appSrc.includes('const onVis') && appSrc.includes('runCd()'));
check('app has a tempo count-in', appSrc.includes('COUNT_IN') && appSrc.includes('const fresh = !running'));

console.log((fails ? '✗ ' : '✓ ') + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
