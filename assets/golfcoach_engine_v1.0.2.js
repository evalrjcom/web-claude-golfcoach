/*!
 * golfcoach_engine_v1.0.2.js — Golf Coach v1.0.2 swing engine
 * 3D forward/inverse-kinematics golfer, P1–P10 keyframe timeline, club setups,
 * and a dependency-free Canvas2D renderer with orbit camera and coaching overlays.
 *
 * World frame (right-handed golfer): +x = toward target, +y = up, +z = from golfer toward ball.
 * Units: metres, degrees (converted at the edge), seconds.
 * Works in browsers (window.GolfEngine) and Node (module.exports) for headless tests.
 */
(function (root) {
  'use strict';

  const VERSION = '1.0.2';
  const D2R = Math.PI / 180;
  const R2D = 180 / Math.PI;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, u) => a + (b - a) * u;

  // ---------- small immutable vec3 kit (objects are tiny; V8 handles these well) ----------
  const V = (x, y, z) => ({ x, y, z });
  const add = (a, b) => V(a.x + b.x, a.y + b.y, a.z + b.z);
  const sub = (a, b) => V(a.x - b.x, a.y - b.y, a.z - b.z);
  const scl = (a, s) => V(a.x * s, a.y * s, a.z * s);
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const cross = (a, b) => V(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
  const vlen = (a) => Math.sqrt(dot(a, a));
  const norm = (a, fb) => { const l = vlen(a); return l > 1e-9 ? scl(a, 1 / l) : (fb || V(0, 1, 0)); };
  const lerpV = (a, b, u) => V(lerp(a.x, b.x, u), lerp(a.y, b.y, u), lerp(a.z, b.z, u));
  const arr = (a) => V(a[0], a[1], a[2]);
  // Rodrigues rotation of p around unit axis k by ang (radians)
  function rotAxis(p, k, ang) {
    const c = Math.cos(ang), s = Math.sin(ang), kd = dot(k, p), kx = cross(k, p);
    return V(p.x * c + kx.x * s + k.x * kd * (1 - c),
             p.y * c + kx.y * s + k.y * kd * (1 - c),
             p.z * c + kx.z * s + k.z * kd * (1 - c));
  }
  const angleDeg = (a, b) => Math.acos(clamp(dot(norm(a), norm(b)), -1, 1)) * R2D;

  // ---------- anthropometry (≈1.78 m golfer) ----------
  const BODY = Object.freeze({
    ankleY: 0.08, shin: 0.44, thigh: 0.44, hipHalf: 0.095, spine: 0.52,
    shoulderHalf: 0.18, neck: 0.07, headR: 0.105, upper: 0.28, fore: 0.30,
    maxProtract: 0.08, // shoulder blade reach allowance before an arm is drawn stretched
    maxProtractTrail: 0.13 // v1.0.2: trail shoulder drops/reaches further (trail hand is lower on the grip)
  });
  const BALL_R = 0.02135;
  // v1.0.2: hip joints sit over the heels (was 3 cm further back), thighs drawn and measured with one radius,
  // so the address "hands-to-thigh" gap can be measured honestly and solved to the teaching spec.
  const HIP_FWD = 0.03;
  const THIGH_R = 0.085;
  // The femur angles forward from a deep hip socket: the thigh's mass (and front surface) sits ahead of the joint.
  // Model it by starting the drawn/measured thigh THIGH_FWD in front of the hip joint along the pelvis normal.
  const THIGH_FWD = 0.07;
  const ARM_REACH = 0.574; // comfortable extended lead-arm reach, shoulder → lead-hand centre

  // ---------- club setups: beginner reference specs (typical men's standard; women's ≈1 in shorter) ----------
  // len (m), lie (deg), stance = ankle-to-ankle width (m), ballX (+ = toward lead foot), handsZ,
  // leanA/leanI = shaft lean at address/impact (deg, + = hands toward target), bend/side = spine (deg),
  // shiftX = pelvis offset at address for weight distribution, headLen/headRad = clubhead draw size.
  const CLUBS = Object.freeze({
    driver: { id: 'driver', name: 'Driver', gapIn: 7, lenIn: 45.5, len: 1.156, lie: 58, addrLie: 46, pzAdj: -0.03, /* v1.0.2 retuned: hands-low address so the lead arm hangs straight */ grip: 0.08, stance: 0.50, ballX: 0.19, tee: true,
      handsZ: 0.40, leanA: 0, leanI: 0, bend: 33, side: 12, shiftX: -0.03, headLen: 0.115, headRad: 0.028,
      weight: '40 / 60', lead: 40, pyAdj: -0.03, kind: 'full' },
    wood3: { id: 'wood3', name: '3-Wood', gapIn: 6.5, lenIn: 43, len: 1.092, lie: 57.5, addrLie: 49, pzAdj: -0.01, /* v1.0.2 retuned */ grip: 0.07, stance: 0.47, ballX: 0.13, tee: false,
      handsZ: 0.38, leanA: 0, leanI: 2, bend: 34, side: 10, shiftX: -0.015, headLen: 0.10, headRad: 0.022,
      weight: '45 / 55', lead: 45, pyAdj: -0.022, kind: 'full' },
    hybrid: { id: 'hybrid', name: 'Hybrid', gapIn: 6, lenIn: 40, len: 1.016, lie: 60, addrLie: 54, pzAdj: -0.02, /* v1.0.2 retuned */ stance: 0.44, ballX: 0.07, tee: false,
      handsZ: 0.33, leanA: 2, leanI: 5, bend: 35, side: 7, shiftX: 0, headLen: 0.09, headRad: 0.018,
      weight: '50 / 50', lead: 50, pyAdj: -0.012, kind: 'full' },
    iron7: { id: 'iron7', name: '7-Iron', gapIn: 5, lenIn: 37, len: 0.940, lie: 62.5, stance: 0.40, ballX: 0.01, tee: false,
      handsZ: 0.31, leanA: 3, leanI: 9, bend: 38, side: 6, shiftX: 0.01, headLen: 0.075, headRad: 0.014,
      weight: '50 / 50 → 55 / 45', lead: 52, pyAdj: 0, kind: 'full' },
    wedge: { id: 'wedge', name: 'Pitching Wedge', gapIn: 4.5, lenIn: 35.75, len: 0.908, lie: 64, stance: 0.34, ballX: 0.0, tee: false,
      handsZ: 0.30, leanA: 5, leanI: 11, bend: 40, side: 4, shiftX: 0.02, headLen: 0.075, headRad: 0.014,
      weight: '55 / 45', lead: 55, pyAdj: 0.004, kind: 'full' },
    chip: { id: 'chip', name: 'Chip (PW / 9-iron)', gapIn: 3.5, lenIn: 35.75, len: 0.88, lie: 64, stance: 0.22, ballX: -0.03, tee: false,
      handsZ: 0.28, leanA: 12, leanI: 14, bend: 41, side: 2, shiftX: 0.05, headLen: 0.075, headRad: 0.014,
      weight: '65 / 35', lead: 65, pyAdj: 0, kind: 'chip' },
    putter: { id: 'putter', name: 'Putter', lenIn: 34, len: 0.864, lie: 70, stance: 0.32, ballX: 0.04, tee: false,
      handsZ: 0.27, leanA: 3, leanI: 3, bend: 45, side: 2, shiftX: 0.0, headLen: 0.105, headRad: 0.016,
      weight: '50 / 50', lead: 50, pyAdj: 0, kind: 'putt' }
  });

  // ---------- keyframes: P-system positions (7-iron reference golfer) ----------
  // h = lead-hand centre (world), c = shaft direction hands→clubhead (unit-ish), f = face-normal hint,
  // pt = pelvis turn (+ = away from target), px/py/pz = pelvis centre, tt = thorax turn about spine,
  // bend = spine forward bend, side = spine tilt away from target, heel = trail heel lift 0..1, look 0 ball → 1 target.
  // h/c on P1 and P7 are computed from the club setup (null here).
  const FULL_KEYS = [
    { id: 'P1', name: 'Address', h: null, c: null, f: [1, 0, 0], pt: 0, px: 0, py: 0.93, pz: -0.09, tt: 0, bend: 38, side: 6, heel: 0, look: 0, stop: true, dt: 0.27, hw: 1 },
    { straight: true, id: 'P2', name: 'Takeaway', h: [-0.273, 0.837, 0.320], c: [-0.97, 0.06, 0.22], f: [0, 0.2, 1], pt: 12, px: -0.01, py: 0.93, pz: -0.09, tt: 34, bend: 38, side: 7, heel: 0, look: 0, dt: 0.23, hw: 0.8 },
    { straight: true, id: 'P3', name: 'Lead arm parallel', h: [-0.570, 1.175, 0.151], c: [0.05, 0.95, -0.30], f: [0.4, -0.2, 0.9], pt: 30, px: -0.02, py: 0.925, pz: -0.085, tt: 72, bend: 37, side: 9, heel: 0, look: 0, dt: 0.30, hw: 0.5 },
    { straight: true, id: 'P4', name: 'Top of backswing', h: [-0.38, 1.62, 0.05], c: [0.95, 0.12, -0.10], f: [0.2, -0.8, 0.5], pt: 45, px: -0.02, py: 0.92, pz: -0.08, tt: 90, bend: 36, side: 10, heel: 0, look: 0, stop: true, dt: 0.12, hw: 0.4, top: true },
    { straight: true, id: 'P5', name: 'Downswing — lead arm parallel', h: [-0.507, 1.124, 0.188], c: [0.12, 0.96, -0.26], f: [0.4, -0.2, 0.9], pt: 14, px: 0.05, py: 0.92, pz: -0.09, tt: 55, bend: 37, side: 14, heel: 0.03, look: 0, dt: 0.08, hw: 0.5 },
    { straight: true, id: 'P6', name: 'Delivery — shaft parallel', h: [-0.201, 0.815, 0.335], c: [-0.96, 0.05, 0.27], f: [0, 0.2, 1], pt: -20, px: 0.08, py: 0.915, pz: -0.09, tt: 22, bend: 37, side: 18, heel: 0.08, look: 0, dt: 0.06667, hw: 0.8 }, // v1.0.1 FIX: 0.12+0.08+0.06667 = 0.2667 s → exact 3:1
    { id: 'P7', name: 'Impact', h: null, c: null, f: [1, 0, 0], pt: -38, px: 0.10, py: 0.925, pz: -0.09, tt: -12, bend: 36, side: 20, heel: 0.15, look: 0, dt: 0.08, hw: 1, impact: true },
    { straight: true, id: 'P8', name: 'Release — shaft parallel', h: [0.272, 0.964, 0.275], c: [0.96, 0.10, 0.25], f: [0, 0.2, 1], pt: -55, px: 0.12, py: 0.935, pz: -0.08, tt: -50, bend: 32, side: 19, heel: 0.35, look: 0.35, dt: 0.12, hw: 0.5 },
    { id: 'P9', name: 'Trail arm parallel', h: [0.44, 1.20, 0.16], c: [-0.10, 0.95, -0.30], f: [-0.4, -0.2, 0.9], pt: -70, px: 0.14, py: 0.945, pz: -0.07, tt: -86, bend: 24, side: 13, heel: 0.7, look: 0.8, dt: 0.50, hw: 0.5 },
    { id: 'P10', name: 'Finish', h: [0.17, 1.56, -0.12], c: [-0.80, -0.45, -0.30], f: [0, -0.8, 0.5], pt: -88, px: 0.16, py: 0.955, pz: -0.05, tt: -108, bend: 8, side: 2, heel: 1, look: 1, stop: true, dt: 0, hw: 0.3 }
  ];

  // Chipping: small arm-and-shoulder motion, 2:1 tempo, hands lead through impact.
  const CHIP_KEYS = [
    { id: 'C1', name: 'Chip setup', h: null, c: null, f: [1, 0, 0], pt: 0, px: 0, py: 0.925, pz: -0.09, tt: 0, bend: 41, side: 2, heel: 0, look: 0, stop: true, dt: 0.50, hw: 1 },
    { id: 'C2', name: 'Chip backstroke', hd: [-0.19, 0.05, 0.0], c: [-0.58, -0.68, 0.45], f: [0.6, 0, 0.8], pt: 5, px: -0.005, py: 0.925, pz: -0.09, tt: 18, bend: 41, side: 2, heel: 0, look: 0, stop: true, dt: 0.25, hw: 1, top: true },
    { id: 'C3', name: 'Chip contact', h: null, c: null, f: [1, 0, 0], pt: -14, px: 0.01, py: 0.925, pz: -0.09, tt: -6, bend: 41, side: 3, heel: 0.05, look: 0, dt: 0.30, hw: 1, impact: true },
    { id: 'C4', name: 'Chip hold-finish', hd: [0.20, 0.07, -0.02], c: [-0.02, -0.85, 0.52], f: [1, 0.3, 0.2], pt: -24, px: 0.02, py: 0.93, pz: -0.09, tt: -26, bend: 40, side: 3, heel: 0.1, look: 0.5, stop: true, dt: 0, hw: 1 }
  ];

  // Putting: shoulders rock the arms-and-putter as one pendulum, 2:1 tempo. rock = pendulum angle (deg, − = back).
  const PUTT_KEYS = [
    { id: 'U1', name: 'Putting setup', rock: 0, pt: 0, px: 0, py: 0.925, pz: -0.10, tt: 0, bend: 45, side: 2, heel: 0, look: 0, stop: true, dt: 0.60, f: [1, 0, 0] },
    { id: 'U2', name: 'Backstroke', rock: -11, pt: 0, px: 0, py: 0.925, pz: -0.10, tt: 11, bend: 45, side: 2, heel: 0, look: 0, stop: true, dt: 0.30, f: [1, 0, 0], top: true },
    { id: 'U3', name: 'Putter impact', rock: 0, pt: 0, px: 0, py: 0.925, pz: -0.10, tt: 0, bend: 45, side: 2, heel: 0, look: 0, dt: 0.42, f: [1, 0, 0], impact: true },
    { id: 'U4', name: 'Through-stroke', rock: 13, pt: 0, px: 0, py: 0.925, pz: -0.10, tt: -13, bend: 45, side: 2, heel: 0, look: 0.2, stop: true, dt: 0, f: [1, 0, 0] }
  ];

  const SWINGS = Object.freeze({
    full: { id: 'full', name: 'Full swing' },
    three_quarter: { id: 'three_quarter', name: '¾ swing' },
    half: { id: 'half', name: 'Half swing (9-to-3)' },
    chip: { id: 'chip', name: 'Chip' },
    putt: { id: 'putt', name: 'Putt' }
  });

  // channel layout for interpolation
  // 0-2 hand, 3-5 club dir, 6-8 face, 9 pt, 10 px, 11 py, 12 pz, 13 tt, 14 bend, 15 side, 16 heel, 17 look
  const NCH = 18;
  function keyToChannels(k) {
    return [k.h[0], k.h[1], k.h[2], k.c[0], k.c[1], k.c[2], k.f[0], k.f[1], k.f[2],
      k.pt, k.px, k.py, k.pz, k.tt, k.bend, k.side, k.heel, k.look];
  }

  // address/impact solve: shaft up-vector from hosel to lead hand given lie & lean
  function shaftUp(lieDeg, leanDeg) {
    const l = lieDeg * D2R, s = leanDeg * D2R;
    return V(Math.sin(l) * Math.sin(s), Math.sin(l) * Math.cos(s), -Math.cos(l));
  }

  function makeSetup(club, handsZOverride) {
    const handsZ = Number.isFinite(handsZOverride) ? handsZOverride : club.handsZ;
    // lead-hand centre to hosel; long clubs are gripped ~1 in down and set slightly "hands-low"
    const Lh = club.len - (club.grip || 0.06);
    const lieA = club.addrLie || club.lie;
    const up = shaftUp(lieA, club.leanA);
    const ballY = club.tee ? 0.056 : BALL_R;
    const hoselZ = handsZ + Lh * Math.cos(lieA * D2R);
    const ball = V(club.ballX, ballY, hoselZ + club.headLen * 0.5);
    const hosel = V(club.ballX - (BALL_R + club.headRad * 0.6), club.headRad, hoselZ);
    const handsA = add(hosel, scl(up, Lh));
    const upI = shaftUp(lieA + 2.5, club.leanI);
    const hoselI = V(club.ballX - BALL_R * 0.7, club.headRad, hoselZ);
    const handsI = add(hoselI, scl(upI, Lh));
    return { club, Lh, ball, hosel, handsA, handsI, handsZ, dirA: scl(up, -1), dirI: scl(upI, -1) };
  }

  const REF_SETUP = makeSetup(CLUBS.iron7);

  // Resolve a key list into concrete channel vectors for a given club
  function resolveFullKeys(keys, setup) {
    const c = setup.club, ref = REF_SETUP;
    const dH = sub(setup.handsA, ref.handsA);
    const dBend = c.bend - CLUBS.iron7.bend, dSide = c.side - CLUBS.iron7.side;
    const dShift = c.shiftX - CLUBS.iron7.shiftX;
    return keys.map((k) => {
      const o = Object.assign({}, k);
      if (k.id === 'P1') { o.h = [setup.handsA.x, setup.handsA.y, setup.handsA.z]; o.c = [setup.dirA.x, setup.dirA.y, setup.dirA.z]; }
      else if (k.id === 'P7') { o.h = [setup.handsI.x, setup.handsI.y, setup.handsI.z]; o.c = [setup.dirI.x, setup.dirI.y, setup.dirI.z]; }
      else { const w = k.hw; o.h = [k.h[0] + dH.x * w, k.h[1] + dH.y * w, k.h[2] + dH.z * w]; }
      const fade = k.id === 'P9' ? 0.5 : k.id === 'P10' ? 0 : 1;
      o.bend = k.bend + dBend * fade; o.side = k.side + dSide * fade;
      o.py = k.py + c.pyAdj * (k.id === 'P10' ? 0.3 : 1);
      if (k.id === 'P1') o.px = k.px + c.shiftX; else o.px = k.px + dShift * fade;
      o.pz = k.pz + (c.pzAdj || 0) * fade;
      return o;
    });
  }

  // Keep the lead arm extended on backswing/downswing/release keys: re-project the hands onto the
  // lead arm's reach sphere. Shoulder position does not depend on the hands, so one pass is exact.
  function straightenKeys(keys, setup) {
    return keys.map((k) => {
      if (!k.straight) return k;
      const P = solvePose(keyToChannels(k), setup);
      const sh = P.leadShoulder;
      const nh = add(sh, scl(norm(sub(arr(k.h), sh)), ARM_REACH));
      return Object.assign({}, k, { h: [nh.x, nh.y, nh.z] });
    });
  }

  function resolveChipKeys(setup) {
    const c = setup.club;
    return CHIP_KEYS.map((k) => {
      const o = Object.assign({}, k);
      o.bend = c.bend; o.side = k.side;
      if (k.id === 'C1') { o.h = [setup.handsA.x, setup.handsA.y, setup.handsA.z]; o.c = [setup.dirA.x, setup.dirA.y, setup.dirA.z]; o.px = c.shiftX; }
      else if (k.id === 'C3') { o.h = [setup.handsI.x, setup.handsI.y, setup.handsI.z]; o.c = [setup.dirI.x, setup.dirI.y, setup.dirI.z]; o.px = c.shiftX + 0.01; }
      else { o.h = [setup.handsA.x + k.hd[0], setup.handsA.y + k.hd[1], setup.handsA.z + k.hd[2]]; o.px = c.shiftX + k.px; }
      return o;
    });
  }

  function resolvePuttKeys(setup) {
    const c = setup.club;
    // pendulum pivot ≈ between the shoulders at address
    const pivot = V(0, 0.925 + BODY.spine * Math.cos(c.bend * D2R) + 0.02, -0.10 + HIP_FWD + BODY.spine * Math.sin(c.bend * D2R)); // v1.0.2: track HIP_FWD
    const zAxis = V(0, 0, 1);
    return PUTT_KEYS.map((k) => {
      const o = Object.assign({}, k);
      const a = k.rock * D2R; // rotating about +z by a < 0 swings the hanging pendulum toward −x (away from target)
      const h = add(pivot, rotAxis(sub(setup.handsA, pivot), zAxis, a));
      const d = rotAxis(setup.dirA, zAxis, a);
      o.h = [h.x, h.y, h.z]; o.c = [d.x, d.y, d.z];
      o.bend = c.bend; o.side = c.side;
      return o;
    });
  }

  // ---------- Hermite timeline ----------
  function buildTimeline(keys, leadIn, hold) {
    const ch = keys.map(keyToChannels);
    const t = []; let acc = leadIn;
    for (let i = 0; i < keys.length; i++) { t.push(acc); acc += keys[i].dt || 0; }
    const total = t[t.length - 1] + hold;
    const m = ch.map((p, i) => {
      if (keys[i].stop || i === 0 || i === keys.length - 1) return new Array(NCH).fill(0);
      const out = new Array(NCH);
      const dtt = t[i + 1] - t[i - 1];
      // v1.0.1 FIX: a collapsed neighbourhood (dtt≈0) produced Infinity/NaN tangents → zero tangent instead
      for (let j = 0; j < NCH; j++) out[j] = dtt > 1e-6 ? (ch[i + 1][j] - ch[i - 1][j]) / dtt : 0;
      return out;
    });
    let topIdx = keys.findIndex((k) => k.top); if (topIdx < 0) topIdx = 0;
    let impIdx = keys.findIndex((k) => k.impact); if (impIdx < 0) impIdx = keys.length - 1;
    return { keys, ch, t, m, total, leadIn, hold, topIdx, impIdx };
  }

  function sampleChannels(tl, time) {
    const { t, ch, m } = tl, n = t.length;
    if (time <= t[0]) return ch[0].slice();
    if (time >= t[n - 1]) return ch[n - 1].slice();
    // v1.0.1 PERF: binary search for the segment (was a linear scan on every sample)
    let lo = 0, hi = n - 2;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (t[mid] < time) lo = mid; else hi = mid - 1; }
    const i = lo;
    const h = t[i + 1] - t[i];
    const u = h > 0 ? (time - t[i]) / h : 1;
    const u2 = u * u, u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    const out = new Array(NCH);
    for (let j = 0; j < NCH; j++) out[j] = h00 * ch[i][j] + h10 * h * m[i][j] + h01 * ch[i + 1][j] + h11 * h * m[i + 1][j];
    return out;
  }

  // Derive a key by sampling an existing timeline (used for ¾ and half swings)
  function keyFromTimeline(tl, time, base) {
    const c = sampleChannels(tl, time);
    return Object.assign({}, base, {
      h: [c[0], c[1], c[2]], c: [c[3], c[4], c[5]], f: [c[6], c[7], c[8]],
      pt: c[9], px: c[10], py: c[11], pz: c[12], tt: c[13], bend: c[14], side: c[15], heel: c[16], look: c[17]
    });
  }

  // ---------- pose solve (FK + 2-bone IK) ----------
  function ik2(root, target, a, b, pole) {
    const d = sub(target, root);
    const dist = vlen(d);
    const n = norm(d, V(0, -1, 0));
    const reach = clamp(dist, Math.abs(a - b) + 1e-4, a + b - 1e-4);
    const cosA = clamp((a * a + reach * reach - b * b) / (2 * a * reach), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    let bd = sub(pole, scl(n, dot(pole, n)));
    if (vlen(bd) < 1e-6) bd = Math.abs(n.y) < 0.9 ? cross(n, V(0, 1, 0)) : cross(n, V(1, 0, 0));
    bd = norm(bd);
    const mid = add(root, add(scl(n, a * cosA), scl(bd, a * sinA)));
    return { mid, end: add(root, scl(n, reach)), stretch: dist - reach };
  }

  function solveArm(shoulder, target, pole, maxShift) {
    const L = BODY.upper + BODY.fore;
    const d = vlen(sub(target, shoulder));
    let sh = shoulder;
    if (d > L - 0.005) { // scapular protraction toward the hands before the arm straightens fully
      const shift = Math.min(d - (L - 0.005), maxShift || BODY.maxProtract);
      sh = add(shoulder, scl(norm(sub(target, shoulder)), shift));
    }
    const r = ik2(sh, target, BODY.upper, BODY.fore, pole);
    return { sh, elbow: r.mid, hand: target, stretch: Math.max(0, r.stretch) };
  }

  function solvePose(c, setup) {
    const club = setup.club;
    const P = {};
    const w = club.stance / 2;
    // feet & trail-heel release
    const h = clamp(c[16], 0, 1);
    P.leadAnkle = V(w, BODY.ankleY, 0);
    P.leadHeel = V(w - 0.01, 0.02, -0.05);
    P.leadToe = V(w + 0.07, 0.02, 0.18);
    P.trailToe = V(-w + 0.02, 0.02, 0.18);
    P.trailAnkle = lerpV(V(-w, BODY.ankleY, 0), V(-w + 0.05, 0.21, 0.11), Math.sin(h * Math.PI / 2));
    P.trailHeel = lerpV(V(-w + 0.01, 0.02, -0.05), V(-w + 0.06, 0.27, 0.10), h);
    // pelvis
    const pt = c[9] * D2R;
    P.pelvis = V(c[10], c[11], c[12] + HIP_FWD); // v1.0.2: HIP_FWD applies to every key set (full, chip, putt)
    const plat = V(Math.cos(pt), 0, Math.sin(pt));
    P.pelvisLat = plat;
    P.leadHip = add(P.pelvis, scl(plat, BODY.hipHalf));
    P.trailHip = sub(P.pelvis, scl(plat, BODY.hipHalf));
    const pn = V(-Math.sin(pt), 0, Math.cos(pt)); // pelvis forward normal
    P.leadThighTop = add(P.leadHip, scl(pn, THIGH_FWD)); // v1.0.2: visible/measured thigh starts ahead of the joint
    P.trailThighTop = add(P.trailHip, scl(pn, THIGH_FWD));
    const kl = ik2(P.leadHip, P.leadAnkle, BODY.thigh, BODY.shin, V(0.25, 0, 1));
    const kt = ik2(P.trailHip, P.trailAnkle, BODY.thigh, BODY.shin, V(-0.15, 0, 1));
    P.leadKnee = kl.mid; P.trailKnee = kt.mid;
    // spine: side tilt (away from target) then forward bend toward ball
    const side = c[15] * D2R, bend = c[14] * D2R;
    const s = norm(V(-Math.sin(side), Math.cos(side) * Math.cos(bend), Math.cos(side) * Math.sin(bend)));
    P.spineAxis = s;
    let l0 = norm(sub(V(1, 0, 0), scl(s, s.x)));
    let n0 = cross(l0, s);
    const T = c[13] * D2R;
    const l = rotAxis(l0, s, -T), n = rotAxis(n0, s, -T);
    P.chestLat = l; P.chestN = n;
    P.shoulderC = add(P.pelvis, scl(s, BODY.spine));
    P.leadShoulder = add(P.shoulderC, scl(l, BODY.shoulderHalf));
    P.trailShoulder = sub(P.shoulderC, scl(l, BODY.shoulderHalf));
    P.neckTop = add(P.shoulderC, scl(s, BODY.neck));
    const hd = norm(add(s, V(0, 0.65, 0)));
    P.head = add(P.neckTop, scl(hd, 0.115));
    // club and hands
    const dir = norm(V(c[3], c[4], c[5]), V(0, -1, 0));
    P.clubDir = dir;
    P.hand = V(c[0], c[1], c[2]);
    P.trailHand = add(P.hand, scl(dir, 0.085));
    P.butt = sub(P.hand, scl(dir, 0.05));
    P.hosel = add(P.hand, scl(dir, setup.Lh));
    let f = V(c[6], c[7], c[8]);
    f = sub(f, scl(dir, dot(f, dir)));
    if (vlen(f) < 1e-4) f = cross(dir, V(0, 1, 0));
    f = norm(f, V(1, 0, 0));
    P.faceN = f;
    const toe = norm(rotAxis(dir, f, -club.lie * D2R));
    P.toe = toe;
    P.clubTip = add(P.hosel, scl(toe, club.headLen));
    // arms
    const la = solveArm(P.leadShoulder, P.hand, norm(add(V(0, -1, 0), scl(l, 0.45))));
    const ta = solveArm(P.trailShoulder, P.trailHand, norm(add(V(0, -1, 0), scl(l, -0.35))), BODY.maxProtractTrail);
    P.leadArm = la; P.trailArm = ta;
    // gaze
    const tgt = V(25, 0, setup.ball.z);
    const look = lerpV(setup.ball, tgt, clamp(c[17], 0, 1));
    P.gaze = norm(sub(look, P.head), V(0, -1, 0));
    P.stance = club.stance;
    return P;
  }

  // ---------- address hand gap (v1.0.2) ----------
  function segDist(p, a, b) {
    const ab = sub(b, a), ap = sub(p, a);
    const t = clamp(dot(ab, ap) / Math.max(1e-9, dot(ab, ab)), 0, 1);
    return vlen(sub(ap, scl(ab, t)));
  }
  // butt of the grip → nearest thigh surface (m). Teaching cue: "a fist to a hand-span".
  function handGap(P) {
    return Math.min(segDist(P.butt, P.leadThighTop, P.leadKnee), segDist(P.butt, P.trailThighTop, P.trailKnee)) - THIGH_R;
  }
  // Solve handsZ so the address gap equals club.gapIn. Gap is monotone in handsZ (pelvis/thighs don't
  // depend on the hands), so a damped secant converges in a few steps — a handful of pose solves per rebuild.
  function solveSetup(club) {
    if (!Number.isFinite(club.gapIn)) return makeSetup(club);
    const target = club.gapIn * 0.0254;
    const addrKey = club.kind === 'chip' ? CHIP_KEYS[0] : club.kind === 'putt' ? PUTT_KEYS[0] : FULL_KEYS[0];
    const gapAt = (z) => {
      const su = makeSetup(club, z);
      const k = Object.assign({}, addrKey, { h: [su.handsA.x, su.handsA.y, su.handsA.z], c: [su.dirA.x, su.dirA.y, su.dirA.z],
        bend: club.bend, side: club.kind === 'full' ? club.side : addrKey.side, px: (addrKey.px || 0) + club.shiftX,
        py: addrKey.py + (club.kind === 'full' ? (club.pyAdj || 0) : 0), pz: addrKey.pz + (club.pzAdj || 0) });
      return handGap(solvePose(keyToChannels(k), su));
    };
    let z0 = club.handsZ, g0 = gapAt(z0), z1 = z0 - (g0 - target), g1 = gapAt(z1);
    for (let i = 0; i < 6 && Math.abs(g1 - target) > 0.002; i++) {
      const slope = Math.abs(g1 - g0) > 1e-6 ? (g1 - g0) / (z1 - z0) : 1;
      const z2 = clamp(z1 - (g1 - target) / slope, 0.15, 0.55);
      z0 = z1; g0 = g1; z1 = z2; g1 = gapAt(z1);
    }
    return makeSetup(club, z1);
  }

  // ---------- coaching metrics measured from a solved pose ----------
  const comX = (P) => P.pelvis.x * 0.55 + P.shoulderC.x * 0.33 + P.head.x * 0.12;
  function measure(P, setup) {
    const s = P.spineAxis;
    const fwd = Math.atan2(s.z, s.y) * R2D;
    const tilt = Math.atan2(-s.x, Math.sqrt(s.y * s.y + s.z * s.z)) * R2D;
    const hip = Math.atan2(P.leadHip.z - P.trailHip.z, P.leadHip.x - P.trailHip.x) * R2D;
    const shoulderLine = Math.atan2(P.leadShoulder.z - P.trailShoulder.z, P.leadShoulder.x - P.trailShoulder.x) * R2D;
    const knee = (a, k, f) => 180 - angleDeg(sub(a, k), sub(f, k));
    // interior lead-arm/shaft angle at the wrists: ≈160° at address (near straight line), ≈90° "L" at P3
    const hinge = 180 - angleDeg(sub(P.hand, P.leadArm.sh), P.clubDir);
    const elbow = 180 - angleDeg(sub(P.leadArm.sh, P.leadArm.elbow), sub(P.hand, P.leadArm.elbow));
    const showLean = P.clubDir.y < -0.8;
    const lean = Math.atan2(P.hand.x - P.hosel.x, P.hand.y - P.hosel.y) * R2D;
    // centre-of-mass proxy: shift relative to the address pose, anchored to the club's address spec
    const lead = clamp(setup.club.lead + ((comX(P) - setup.comX0) / (P.stance / 2)) * 50 * 2.0, 0, 100);
    return {
      spineFwd: fwd, spineTilt: tilt, hipTurn: hip, shoulderTurn: shoulderLine,
      xFactor: shoulderLine - hip, leadKnee: knee(P.leadHip, P.leadKnee, P.leadAnkle),
      trailKnee: knee(P.trailHip, P.trailKnee, P.trailAnkle), hinge, leadElbowBend: elbow, shaftLean: showLean ? lean : null,
      leadWeight: lead, handsHeight: P.hand.y, ballDist: setup.ball.z, handGap: handGap(P)
    };
  }

  // ---------- Engine (timeline + pose cache) ----------
  function createEngine() {
    const st = { clubId: 'iron7', swingId: 'full', tempo: null, setup: null, tl: null, path: null };
    const PATH_HZ = 240;

    function rebuild() {
      const club = CLUBS[st.clubId] || CLUBS.iron7;
      // short-game clubs force their own motion; full-swing clubs can't putt/chip
      if (club.kind === 'chip') st.swingId = 'chip';
      else if (club.kind === 'putt') st.swingId = 'putt';
      else if (st.swingId === 'chip' || st.swingId === 'putt') st.swingId = 'full';
      const setup = solveSetup(club); // v1.0.2: hands placed from the hand-gap spec instead of a fixed handsZ
      let keys;
      if (st.swingId === 'chip') keys = resolveChipKeys(setup);
      else if (st.swingId === 'putt') keys = resolvePuttKeys(setup);
      else {
        const full = straightenKeys(resolveFullKeys(FULL_KEYS, setup), setup);
        if (st.swingId === 'full') keys = full;
        else {
          const ref = buildTimeline(full, 0, 0);
          const tk = (i) => ref.t[i];
          if (st.swingId === 'three_quarter') {
            const top = keyFromTimeline(ref, lerp(tk(2), tk(3), 0.5), { id: 'P4', name: 'Top (¾ swing)', straight: true, stop: true, top: true, dt: 0.12 });
            const fin = keyFromTimeline(ref, lerp(tk(8), tk(9), 0.35), { id: 'P10', name: 'Finish (¾)', stop: true, dt: 0 });
            // v1.0.1 FIX: back 0.80 s / down 0.267 s → exact 3:1 (was 0.77 s → 2.88:1)
            keys = [Object.assign({}, full[0], { dt: 0.29 }), Object.assign({}, full[1], { dt: 0.28 }), Object.assign({}, full[2], { dt: 0.23 }), top,
              Object.assign({}, full[4], { dt: 0.08 }), Object.assign({}, full[5], { dt: 0.06667 }), Object.assign({}, full[6], { dt: 0.08 }),
              Object.assign({}, full[7], { dt: 0.12 }), Object.assign({}, full[8], { dt: 0.40 }), fin];
            keys = straightenKeys(keys, setup);
          } else { // half: 9 o'clock to 3 o'clock
            keys = [Object.assign({}, full[0], { dt: 0.36 }), Object.assign({}, full[1], { dt: 0.34 }),
              Object.assign({}, full[2], { name: 'Top — 9 o\'clock', stop: true, top: true, dt: 0.1333 }), // v1.0.1 FIX: 0.70/0.2333 = exact 3:1
              Object.assign({}, full[5], { dt: 0.10 }), Object.assign({}, full[6], { dt: 0.09 }),
              Object.assign({}, full[7], { dt: 0.16 }), Object.assign({}, full[8], { name: 'Finish — 3 o\'clock', stop: true, dt: 0 })];
          }
        }
      }
      // optional tempo override: scale backswing and downswing segment groups independently
      const tl0 = buildTimeline(keys, 0, 0);
      if (st.tempo) {
        const backSum = tl0.t[tl0.topIdx] - tl0.t[0];
        const downSum = tl0.t[tl0.impIdx] - tl0.t[tl0.topIdx];
        const kb = backSum > 0 ? st.tempo.back / backSum : 1;
        const kd = downSum > 0 ? st.tempo.down / downSum : 1;
        keys = keys.map((k, i) => Object.assign({}, k, { dt: (k.dt || 0) * (i < tl0.topIdx ? kb : kd) }));
      }
      const leadIn = st.tempo ? 0.15 : 0.7;
      const hold = st.tempo ? 0.25 : 1.1;
      st.setup = setup;
      st.tl = buildTimeline(keys, leadIn, hold);
      setup.comX0 = comX(solvePose(sampleChannels(st.tl, 0), setup));
      // precompute clubhead & hand paths for trail overlay (O(1) per frame afterwards)
      const N = Math.ceil(st.tl.total * PATH_HZ) + 1;
      const head = new Float32Array(N * 3), hands = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) {
        const c = sampleChannels(st.tl, i / PATH_HZ);
        const d = norm(V(c[3], c[4], c[5]));
        head[i * 3] = c[0] + d.x * (setup.Lh + setup.club.headLen * 0.5);
        head[i * 3 + 1] = c[1] + d.y * (setup.Lh + setup.club.headLen * 0.5);
        head[i * 3 + 2] = c[2] + d.z * (setup.Lh + setup.club.headLen * 0.5);
        hands[i * 3] = c[0]; hands[i * 3 + 1] = c[1]; hands[i * 3 + 2] = c[2];
      }
      st.path = { hz: PATH_HZ, n: N, head, hands };
    }

    function ballAt(time) {
      const tl = st.tl, b = st.setup.ball;
      const ti = tl.t[tl.impIdx];
      if (time <= ti) return { pos: b, moving: false, launched: false };
      const dt = time - ti;
      if (st.swingId === 'putt') {
        const v0 = 1.55, a = 0.85, tStop = v0 / a;
        const tt = Math.min(dt, tStop);
        return { pos: V(b.x + v0 * tt - 0.5 * a * tt * tt, BALL_R, b.z), moving: dt < tStop, launched: true };
      }
      if (st.swingId === 'chip') {
        const vx = 5.5, vy = 2.6, g = 9.81, tLand = 2 * vy / g;
        if (dt < tLand) return { pos: V(b.x + vx * dt, BALL_R + vy * dt - 0.5 * g * dt * dt, b.z), moving: true, launched: true };
        const x0 = b.x + vx * tLand, v1 = vx * 0.55, a = 1.6, tr = Math.min(dt - tLand, v1 / a);
        return { pos: V(x0 + v1 * tr - 0.5 * a * tr * tr, BALL_R, b.z), moving: tr < v1 / a, launched: true };
      }
      const scale = st.swingId === 'half' ? 0.55 : st.swingId === 'three_quarter' ? 0.8 : 1;
      const lift = st.clubId === 'driver' ? 0.55 : st.clubId === 'wedge' ? 1.25 : 0.9;
      const vx = 32 * scale, vy = 11 * scale * lift;
      return { pos: V(b.x + vx * dt, b.y + vy * dt - 4.9 * dt * dt, b.z + 0.15 * dt), moving: true, launched: true };
    }

    const api = {
      VERSION,
      set(opts) {
        if (opts.club && CLUBS[opts.club]) st.clubId = opts.club;
        if (opts.swing && SWINGS[opts.swing]) st.swingId = opts.swing;
        if ('tempo' in opts) {
          const tp = opts.tempo;
          st.tempo = tp && isFinite(tp.back) && isFinite(tp.down) && tp.back > 0.05 && tp.down > 0.02
            ? { back: Math.min(tp.back, 3), down: Math.min(tp.down, 2) } : null;
        }
        rebuild();
        return api;
      },
      get clubId() { return st.clubId; },
      get swingId() { return st.swingId; },
      get tempo() { return st.tempo ? { back: st.tempo.back, down: st.tempo.down } : null; }, // v1.0.2: lets the render worker mirror state
      get club() { return st.setup.club; },
      get setup() { return st.setup; },
      get timeline() { return st.tl; },
      get duration() { return st.tl.total; },
      get path() { return st.path; },
      keyTime(i) { const t = st.tl.t; return t[clamp(i | 0, 0, t.length - 1)]; },
      get keys() { return st.tl.keys; },
      phaseAt(time) {
        const t = st.tl.t; let best = 0, bd = Infinity;
        for (let i = 0; i < t.length; i++) { const d = Math.abs(time - t[i]); if (d < bd) { bd = d; best = i; } }
        return best;
      },
      segmentAt(time) {
        const t = st.tl.t; if (!Number.isFinite(time)) return 0;
        let i = 0; while (i < t.length - 1 && time >= t[i + 1] - 1e-9) i++; // v1.0.1 FIX: float epsilon so seeking to keyTime(i) always lands on key i
        return i;
      },
      poseAt(time) {
        if (!Number.isFinite(time)) time = 0; // v1.0.1 FIX: NaN time (e.g. bad scrub value) poisoned every joint
        const c = sampleChannels(st.tl, clamp(time, 0, st.tl.total));
        const P = solvePose(c, st.setup);
        P.ball = ballAt(time);
        return P;
      },
      measure(P) { return measure(P, st.setup); },
      tempoRatio() {
        const tl = st.tl;
        const b = tl.t[tl.topIdx] - tl.t[0], d = tl.t[tl.impIdx] - tl.t[tl.topIdx];
        return { back: b, down: d, ratio: d > 0 ? b / d : 0 };
      }
    };
    rebuild();
    return api;
  }

  // =====================================================================================
  // Renderer
  // =====================================================================================
  const PALETTE = {
    skin: '#e0b48f', skinDark: '#b98a66', shirt: '#2f7d6d', shirtDark: '#1f5a4e', pants: '#3b4150', pantsDark: '#2a2f3b',
    shoe: '#f1f1ee', cap: '#f4f1e8', glove: '#ffffff', shaft: '#c9ced6', grip: '#1c1f26', head: '#9aa3ad', headDark: '#5c636c',
    driverHead: '#2b2f38', putterHead: '#b7bec7', ball: '#ffffff', plane: 'rgba(120,200,255,0.13)', planeEdge: 'rgba(120,200,255,0.55)',
    trail: '#ffcc4d', hands: '#6ee7b7', spine: '#ffcc4d', ghost: 'rgba(255,255,255,0.16)', text: '#e8edf5'
  };

  function createRenderer(canvas) {
    const ctx = canvas.getContext('2d', { alpha: false });
    let W = 0, H = 0, dpr = 1;
    const cam = { yaw: 0, pitch: 8, zoom: 1, target: V(0, 0.92, 0.25), dist: 4.6 };
    let lefty = false;
    let basis = null;
    let sizeDirty = true; // v1.0.1 PERF: getBoundingClientRect() ran every frame (forced layout after HUD writes)

    let given = null; // v1.0.2: {w,h,dpr} pushed by the host page (required for OffscreenCanvas)
    function resize() {
      if (!sizeDirty && W > 0) return;
      sizeDirty = false;
      let rw, rh;
      if (given) { rw = given.w; rh = given.h; dpr = given.dpr; }
      else if (typeof canvas.getBoundingClientRect === 'function') {
        const r = canvas.getBoundingClientRect(); rw = r.width; rh = r.height;
        dpr = Math.min(2, (root.devicePixelRatio || 1));
      } else { rw = canvas.width || 640; rh = canvas.height || 480; dpr = 1; }
      const w = Math.max(240, Math.round(rw)), h = Math.max(200, Math.round(rh));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      }
      W = w; H = h;
    }

    function setupBasis() {
      const a = cam.yaw * D2R, e = cam.pitch * D2R;
      const r = V(Math.cos(a), 0, Math.sin(a));
      const c = norm(add(scl(V(-Math.sin(a), 0, Math.cos(a)), Math.cos(e)), V(0, Math.sin(e), 0)));
      const f = scl(c, -1);
      const u = cross(r, f);
      const fit = Math.min(H / 2.95, W / 2.7) * cam.zoom;
      basis = { r, u, c, F: fit * cam.dist, cx: W / 2, cy: H * 0.5 };
    }

    // project world point → screen {x,y,d,s}; returns null if behind camera
    function proj(p0) {
      const p = lefty ? V(-p0.x, p0.y, p0.z) : p0;
      const q = sub(p, cam.target);
      const depth = dot(q, basis.c);
      const den = cam.dist - depth;
      if (den < 0.25 || !Number.isFinite(den)) return null; // v1.0.1 FIX: NaN-safe projection
      const k = basis.F / den;
      return { x: basis.cx + dot(q, basis.r) * k, y: basis.cy - dot(q, basis.u) * k, d: depth, s: k };
    }

    function capsule(list, a, b, rad, color, edge) {
      const pa = proj(a), pb = proj(b);
      if (!pa || !pb) return;
      list.push({ d: (pa.d + pb.d) / 2, fn: () => {
        const wpx = Math.max(1, rad * 2 * (pa.s + pb.s) / 2);
        ctx.lineCap = 'round';
        if (edge) { ctx.strokeStyle = edge; ctx.lineWidth = wpx + 2; ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke(); }
        ctx.strokeStyle = color; ctx.lineWidth = wpx; ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
      } });
    }
    function sphere(list, c, rad, color, edge, bias) {
      const p = proj(c); if (!p) return;
      list.push({ d: p.d + (bias || 0), fn: () => {
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1, rad * p.s), 0, Math.PI * 2);
        ctx.fillStyle = color; ctx.fill(); if (edge) { ctx.strokeStyle = edge; ctx.lineWidth = 1.5; ctx.stroke(); }
      } });
    }
    function poly(list, pts, fill, stroke, bias) {
      const pp = pts.map(proj); if (pp.some((x) => !x)) return;
      const d = pp.reduce((s, x) => s + x.d, 0) / pp.length + (bias || 0);
      list.push({ d, fn: () => {
        ctx.beginPath(); ctx.moveTo(pp[0].x, pp[0].y); for (let i = 1; i < pp.length; i++) ctx.lineTo(pp[i].x, pp[i].y); ctx.closePath();
        ctx.fillStyle = fill; ctx.fill(); if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.2; ctx.stroke(); }
      } });
    }

    function drawGround(setup, opts) {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#0d1118'); g.addColorStop(1, '#151b26');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      // turf disc
      const R = 3.6, pts = [];
      for (let i = 0; i < 64; i++) { const a = i / 64 * Math.PI * 2; pts.push(proj(V(Math.cos(a) * R, 0, 0.3 + Math.sin(a) * R))); }
      if (pts.every(Boolean)) {
        ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath();
        ctx.fillStyle = '#1f4d32'; ctx.fill();
      }
      // mowing stripes parallel to target line
      for (let k = -3; k <= 3; k += 2) {
        const z0 = 0.3 + k * 0.5, z1 = z0 + 0.5, x = Math.sqrt(Math.max(0, R * R - Math.pow(Math.max(Math.abs(z0 - 0.3), Math.abs(z1 - 0.3)), 2)));
        const q = [V(-x, 0, z0), V(x, 0, z0), V(x, 0, z1), V(-x, 0, z1)].map(proj);
        if (q.every(Boolean)) { ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.fillStyle = 'rgba(255,255,255,0.035)'; ctx.fill(); }
      }
      // hitting mat
      const mat = [V(-0.85, 0.002, -0.45), V(0.85, 0.002, -0.45), V(0.85, 0.002, 1.25), V(-0.85, 0.002, 1.25)].map(proj);
      if (mat.every(Boolean)) { ctx.beginPath(); mat.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.fillStyle = '#2a6b45'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1; ctx.stroke(); }
      // target line arrow
      const bz = setup.ball.z;
      line3(V(-1.2, 0.003, bz), V(3.2, 0.003, bz), 'rgba(255,255,255,0.18)', 1, [6, 6]);
      const tip = proj(V(3.3, 0.003, bz)), tl = proj(V(3.05, 0.003, bz - 0.1)), tr = proj(V(3.05, 0.003, bz + 0.1));
      if (tip && tl && tr) { ctx.beginPath(); ctx.moveTo(tip.x, tip.y); ctx.lineTo(tl.x, tl.y); ctx.lineTo(tr.x, tr.y); ctx.closePath(); ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fill(); }
      if (opts.guides) {
        // alignment sticks: feet line and target line, parallel ("railroad tracks")
        line3(V(-0.9, 0.006, 0.24), V(0.9, 0.006, 0.24), '#ff9f43', 3);
        line3(V(-0.9, 0.006, bz + 0.22), V(0.9, 0.006, bz + 0.22), '#ff9f43', 3);
        line3(V(setup.ball.x, 0.006, 0.30), V(setup.ball.x, 0.006, bz - 0.06), 'rgba(255,159,67,0.6)', 2, [4, 4]);
      }
    }

    function line3(a, b, color, width, dash) {
      const pa = proj(a), pb = proj(b); if (!pa || !pb) return;
      ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = width; if (dash) ctx.setLineDash(dash);
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke(); ctx.restore();
    }

    function shadow(P) {
      const pts = [P.leadAnkle, P.trailAnkle, P.hosel, V(P.pelvis.x, 0, P.pelvis.z), V(P.head.x, 0, P.head.z)];
      const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cz = pts.reduce((s, p) => s + p.z, 0) / pts.length;
      const sp = [];
      for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; sp.push(proj(V(cx + Math.cos(a) * 0.42, 0.004, cz + Math.sin(a) * 0.26))); }
      if (sp.every(Boolean)) { ctx.beginPath(); sp.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fill(); }
    }

    function bodyPrims(list, P, setup, ghost) {
      const C = ghost ? null : PALETTE;
      const col = (k) => (ghost ? PALETTE.ghost : C[k]);
      const edge = ghost ? null : 'rgba(0,0,0,0.35)';
      const club = setup.club;
      // feet
      capsule(list, P.leadHeel, P.leadToe, 0.045, col('shoe'), edge);
      capsule(list, P.trailHeel, P.trailToe, 0.045, col('shoe'), edge);
      // legs
      capsule(list, P.leadThighTop, P.leadKnee, THIGH_R, col('pants'), edge);
      capsule(list, P.leadKnee, P.leadAnkle, 0.058, col('pants'), edge);
      capsule(list, P.trailThighTop, P.trailKnee, THIGH_R, col('pantsDark'), edge);
      capsule(list, P.trailKnee, P.trailAnkle, 0.058, col('pantsDark'), edge);
      capsule(list, P.leadThighTop, P.trailThighTop, 0.10, col('pants'), edge); // v1.0.2: pelvis volume follows the thigh tops
      // torso as filled quad + spine capsule for volume
      const tq = [P.leadHip, P.leadShoulder, P.trailShoulder, P.trailHip];
      poly(list, tq.map((p) => add(p, scl(P.chestN, 0.02))), col('shirt'), edge, 0.0);
      capsule(list, add(P.pelvis, scl(P.spineAxis, 0.08)), sub(P.shoulderC, scl(P.spineAxis, 0.04)), 0.13, col('shirt'), null);
      capsule(list, P.leadShoulder, P.trailShoulder, 0.07, col('shirt'), edge);
      capsule(list, P.shoulderC, P.neckTop, 0.045, col('skin'), null);
      // head + cap with visor showing gaze
      sphere(list, P.head, BODY.headR, col('skin'), edge, 0.001);
      const capTop = add(P.head, scl(norm(add(P.spineAxis, V(0, 0.8, 0))), 0.04));
      sphere(list, capTop, BODY.headR * 0.95, col('cap'), edge, 0.002);
      const visor = add(add(P.head, scl(P.gaze, BODY.headR * 0.95)), V(0, 0.035, 0));
      capsule(list, add(P.head, V(0, 0.04, 0)), visor, 0.03, ghost ? PALETTE.ghost : '#d7d2c4', null);
      // arms (trail arm slightly darker)
      const la = P.leadArm, ta = P.trailArm;
      capsule(list, P.leadShoulder, la.sh, 0.05, col('shirt'), null);
      capsule(list, la.sh, la.elbow, 0.048, col('shirt'), edge);
      capsule(list, la.elbow, la.hand, 0.04, col('skin'), edge);
      capsule(list, P.trailShoulder, ta.sh, 0.05, col('shirtDark'), null);
      capsule(list, ta.sh, ta.elbow, 0.048, col('shirtDark'), edge);
      capsule(list, ta.elbow, ta.hand, 0.04, col('skinDark'), edge);
      sphere(list, P.hand, 0.045, col('glove'), edge, 0.003);
      sphere(list, P.trailHand, 0.042, col('skin'), edge, 0.004);
      // club
      capsule(list, P.butt, add(P.hand, scl(P.clubDir, 0.2)), 0.013, col('grip'), null);
      capsule(list, add(P.hand, scl(P.clubDir, 0.2)), P.hosel, 0.0065, col('shaft'), null);
      const headCol = ghost ? PALETTE.ghost : club.id === 'driver' || club.id === 'wood3' ? PALETTE.driverHead : club.id === 'putter' ? PALETTE.putterHead : PALETTE.head;
      capsule(list, P.hosel, P.clubTip, club.headRad, headCol, edge);
    }

    function drawPrims(list) { list.sort((a, b) => a.d - b.d); for (const p of list) p.fn(); }

    function drawBall(P, setup) {
      const b = P.ball.pos;
      if (setup.club.tee) { line3(V(setup.ball.x, 0, setup.ball.z), V(setup.ball.x, setup.ball.y - BALL_R, setup.ball.z), '#d8c08a', 3); }
      const p = proj(b); if (!p) return;
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(2, BALL_R * 1.5 * p.s), 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.ball; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1; ctx.stroke();
    }

    function drawPlane(setup) {
      // shaft plane: ball line + address shaft direction (the "pane of glass" idea)
      const b = setup.hosel, up = scl(setup.dirA, -1), ex = V(1, 0, 0);
      const a1 = add(b, scl(ex, -1.6)), a2 = add(b, scl(ex, 1.6));
      const a3 = add(a2, scl(up, 2.1)), a4 = add(a1, scl(up, 2.1));
      const pp = [a1, a2, a3, a4].map(proj); if (pp.some((x) => !x)) return;
      ctx.beginPath(); pp.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath();
      ctx.fillStyle = PALETTE.plane; ctx.fill(); ctx.strokeStyle = PALETTE.planeEdge; ctx.lineWidth = 1; ctx.stroke();
    }

    function drawPath(path, uptoT, color, stride) {
      if (!path) return;
      const n = Math.min(path.n, Math.floor(uptoT * path.hz) + 1);
      ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.beginPath();
      let started = false;
      const arr3 = stride === 'hands' ? path.hands : path.head;
      for (let i = 0; i < n; i += 2) {
        const p = proj(V(arr3[i * 3], arr3[i * 3 + 1], arr3[i * 3 + 2]));
        if (!p) { started = false; continue; }
        if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke(); ctx.restore();
    }

    function drawSpine(P, m) {
      const a = sub(P.pelvis, scl(P.spineAxis, 0.15)), b = add(P.shoulderC, scl(P.spineAxis, 0.32));
      line3(a, b, PALETTE.spine, 2, [5, 4]);
      line3(P.leadShoulder, P.trailShoulder, 'rgba(110,231,183,0.9)', 2);
      line3(P.leadHip, P.trailHip, 'rgba(147,197,253,0.9)', 2);
      const lb = proj(b);
      if (lb && m) tag(lb.x + 6, lb.y - 4, 'Spine ' + m.spineFwd.toFixed(0) + '°', PALETTE.spine);
    }

    function drawHeadBox(P0) {
      // dashed reference circle around the address head position (head stability check)
      const p = proj(P0.head); if (!p) return;
      ctx.save(); ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(p.x, p.y, BODY.headR * 1.9 * p.s, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }

    function tag(x, y, text, color) {
      ctx.save(); ctx.font = '600 12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      const w = ctx.measureText(text).width + 10;
      ctx.fillStyle = 'rgba(10,13,19,0.78)'; ctx.fillRect(x, y - 13, w, 18);
      ctx.fillStyle = color || PALETTE.text; ctx.fillText(text, x + 5, y);
      ctx.restore();
    }

    function drawAngles(P, m, setup) {
      const kp = proj(P.leadKnee); if (kp) tag(kp.x + 8, kp.y, 'Knee flex ' + m.leadKnee.toFixed(0) + '°', '#93c5fd');
      const hp = proj(P.hand); if (hp) tag(hp.x + 10, hp.y + 16, 'Wrist hinge ' + m.hinge.toFixed(0) + '°', PALETTE.hands);
      const sp = proj(P.leadShoulder); if (sp) tag(sp.x + 8, sp.y - 14, 'Shoulders ' + m.shoulderTurn.toFixed(0) + '°', '#6ee7b7');
      const pp = proj(P.leadHip); if (pp) tag(pp.x + 10, pp.y - 2, 'Hips ' + m.hipTurn.toFixed(0) + '°', '#93c5fd');
    }

    function draw(state) {
      resize();
      lefty = !!state.lefty;
      cam.yaw = state.cam.yaw; cam.pitch = state.cam.pitch; cam.zoom = state.cam.zoom || 1;
      const ctxScale = dpr; ctx.setTransform(ctxScale, 0, 0, ctxScale, 0, 0);
      setupBasis();
      const { P, setup, o } = state;
      drawGround(setup, o);
      shadow(P);
      if (o.ghost && state.ghostPose) { const gl = []; bodyPrims(gl, state.ghostPose, setup, true); drawPrims(gl); }
      if (o.trail) { drawPath(state.path, state.t, 'rgba(110,231,183,0.55)', 'hands'); drawPath(state.path, state.t, PALETTE.trail, 'head'); }
      const list = [];
      bodyPrims(list, P, setup, false);
      // ball participates in depth sorting via a deferred primitive
      const bp = proj(P.ball.pos); if (bp) list.push({ d: bp.d, fn: () => drawBall(P, setup) });
      drawPrims(list);
      if (o.plane) drawPlane(setup);
      if (o.headbox && state.ghostPose) drawHeadBox(state.ghostPose);
      if (o.spine) drawSpine(P, state.m);
      if (o.angles && state.m) drawAngles(P, state.m, setup);
    }

    return {
      draw, resize, cam,
      invalidateSize() { sizeDirty = true; },
      setSize(w, h, d) { // v1.0.2: host-measured size; clamps guard against bogus messages
        if (!Number.isFinite(w) || !Number.isFinite(h)) return;
        given = { w: clamp(w, 1, 8192), h: clamp(h, 1, 8192), dpr: clamp(Number.isFinite(d) ? d : 1, 0.5, 2) };
        sizeDirty = true;
      },
      get size() { return { w: W, h: H }; }
    };
  }

  const GolfEngine = { VERSION, CLUBS, SWINGS, BODY, createEngine, createRenderer, _test: { solvePose, measure, makeSetup, solveSetup, handGap, ik2 } };
  if (typeof module !== 'undefined' && module.exports) module.exports = GolfEngine;
  else root.GolfEngine = GolfEngine;
})(typeof window !== 'undefined' ? window : typeof self !== 'undefined' ? self : globalThis); // v1.0.2: also loads in a Worker
