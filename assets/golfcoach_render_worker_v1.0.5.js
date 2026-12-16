/*!
 * golfcoach_render_worker_v1.0.5.js — Golf Coach v1.0.5 OffscreenCanvas render worker
 * Pose solving + Canvas2D drawing run here so the page's main thread only handles input, HUD text and audio.
 * Protocol (main → worker):
 *   {type:'init', canvas: OffscreenCanvas}          transferable
 *   {type:'size', w, h, dpr}                        CSS px + device pixel ratio, measured by the page
 *   {type:'config', cfg:{club, swing, tempo}}       mirrors the page engine's timeline
 *   {type:'frame', t, cam, lefty, o, reduceBall}    latest-wins: frames are coalesced to one per worker rAF
 * Worker → main: {type:'ready'} after init, {type:'error', message} on failure (page then falls back to main-thread drawing).
 */
'use strict';
try {
  importScripts('golfcoach_engine_v1.0.5.js');
} catch (e) {
  self.postMessage({ type: 'error', message: 'engine failed to load in worker: ' + (e && e.message) });
}

let R = null, engine = null, ghost = null, pending = null, scheduled = false;
const nextFrame = typeof self.requestAnimationFrame === 'function'
  ? (fn) => self.requestAnimationFrame(fn)
  : (fn) => setTimeout(fn, 16);

// v1.0.3: + teaching-layer flags
const ALLOWED_O = self.GolfEngine ? self.GolfEngine.OVERLAY_FLAGS : []; // v1.0.5: derived from the engine (was a second hand-kept copy)
const num = (v, d) => (Number.isFinite(v) ? v : d);

function draw() {
  scheduled = false;
  if (!pending || !R || !engine) return;
  const m = pending; pending = null;
  try {
    const fx = engine.fx(num(m.t, 0)); // v1.0.3: pose + look-ahead + focus + tracer in one bundle
    const P = fx.P;
    if (m.reduceBall && P.ball.launched && engine.swingId !== 'putt') { P.ball.pos = engine.setup.ball; fx.tracer = []; }
    const o = {};
    for (const k of ALLOWED_O) o[k] = !!(m.o && m.o[k]); // whitelist overlay flags
    const cam = m.cam || {};
    R.draw({
      fx, P, setup: engine.setup, t: num(m.t, 0), path: engine.path, m: fx.m, reduce: !!m.reduceBall,
      cam: { yaw: num(cam.yaw, 0), pitch: num(cam.pitch, 8), zoom: num(cam.zoom, 1) },
      lefty: !!m.lefty, o, ghostPose: ghost, moving: !!m.moving
    });
  } catch (e) {
    self.postMessage({ type: 'error', message: 'draw failed: ' + (e && e.message) });
  }
}

self.onmessage = (e) => {
  const m = e.data;
  if (!m || typeof m !== 'object' || typeof self.GolfEngine === 'undefined') return;
  switch (m.type) {
    case 'init':
      try {
        R = self.GolfEngine.createRenderer(m.canvas);
        engine = self.GolfEngine.createEngine();
        ghost = engine.poseAt(0);
        self.postMessage({ type: 'ready' });
      } catch (err) { self.postMessage({ type: 'error', message: 'init failed: ' + (err && err.message) }); }
      break;
    case 'size':
      if (R) { R.setSize(+m.w, +m.h, +m.dpr); pending = pending || null; }
      break;
    case 'config':
      if (engine && m.cfg && typeof m.cfg === 'object') {
        const c = m.cfg;
        engine.set({ club: String(c.club || ''), swing: String(c.swing || ''), tempo: c.tempo || null });
        ghost = engine.poseAt(0);
      }
      break;
    case 'frame':
      pending = m; // latest wins
      if (!scheduled) { scheduled = true; nextFrame(draw); }
      break;
    default: break;
  }
};
