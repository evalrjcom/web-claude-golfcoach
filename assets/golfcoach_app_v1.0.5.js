/*!
 * golfcoach_app_v1.0.5.js — Golf Coach v1.0.5 application controller
 * UI wiring for the stage (playback, camera, overlays), the seven coaching tabs, IndexedDB persistence,
 * Web Audio tempo trainer, Screen Wake Lock and the challenge games. Drawing runs in an OffscreenCanvas worker
 * when supported (main-thread fallback). Only same-origin requests (content JSON); no innerHTML.
 */
(function () {
  'use strict';

  const APP_VERSION = '1.0.5';
  const G = window.GolfEngine;
  const K = window.GolfContent;
  const CONTENT_URL = 'assets/golfcoach_content_v1.0.5.json';
  const WORKER_URL = 'assets/golfcoach_render_worker_v1.0.5.js';
  let D = null; // v1.0.2: coaching content is loaded + validated from JSON at boot (was a JS global)
  const statusEl = document.getElementById('status');
  if (!G || !K) { if (statusEl) statusEl.textContent = 'Engine failed to load'; return; }

  // ================================================================ helpers
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  // DOM builder: text is always set via textContent / text nodes (XSS-safe by construction)
  function h(tag, attrs) {
    const e = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'style') e.style.cssText = v; // CSSOM write: allowed under style-src 'self' (setAttribute is not)
        else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (let i = 2; i < arguments.length; i++) append(e, arguments[i]);
    return e;
  }
  function append(e, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach((x) => append(e, x)); return; }
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  const reducePref = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isNarrow = () => window.matchMedia('(max-width: 920px)').matches;
  let toastTimer = 0;
  function toast(msg) {
    let t = $('.toast');
    if (!t) { t = h('div', { class: 'toast', role: 'status' }); document.body.append(t); }
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
  }
  const fmtDeg = (v) => (v == null || !isFinite(v) ? '—' : Math.round(v) + '°');
  const mToIn = (m) => m * 39.3701;
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function isoLocal(d) { const z = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); }
  function todayISO() { return isoLocal(new Date()); }
  // v1.0.4 FIX: own-property lookup — `TABS['constructor']`, `#__proto__`, saved club 'toString' etc. used to be treated as valid keys
  const hasOwn = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
  // v1.0.4 FIX: calendar-day arithmetic via setDate (24 h * n drifted a day across DST changes)
  function daysAgoISO(n) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return isoLocal(d); }

  // ================================================================ persistence (validated on read)
  const STORE_KEY = 'golfcoach.v1';
  const FOCI = ['Putting', 'Chipping', 'Pitching', 'Irons', 'Woods / Driver', 'Drill', 'On-course', 'Fitness / mobility'];
  // v1.0.3: + teaching-layer toggles and guided playback
  // v1.0.5: overlay flags come from the engine (one list); only the non-overlay toggles are named here
  const SETTING_BOOLS = G.OVERLAY_FLAGS.concat(['speak', 'reduce', 'loop', 'guided']);
  function isRealDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return y >= 1970 && y <= 2100 && dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
  }
  const LOG_MAX = 1000;
  const QUIZ_ROUND = 10; // questions per quiz round
  // v1.0.1 FIX: single insertion path — keeps the log sorted newest-first and capped (drill saves skipped both)
  function addLog(e) {
    if (!e) return false;
    store.data.log.unshift(e);
    store.data.log.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    if (store.data.log.length > LOG_MAX) store.data.log.length = LOG_MAX;
    store.save();
    return true;
  }
  function sanitizeLogEntry(x) {
    if (!x || typeof x !== 'object') return null;
    // v1.0.1 FIX: regex alone accepted impossible dates such as 2026-13-45; round-trip through Date to validate
    const date = typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date) && isRealDate(x.date) ? x.date : null;
    const mins = Number.isFinite(+x.mins) ? clamp(Math.round(+x.mins), 0, 600) : null;
    if (!date || mins == null) return null;
    return {
      id: typeof x.id === 'string' && /^[a-z0-9]{1,24}$/i.test(x.id) ? x.id : Math.random().toString(36).slice(2, 12),
      date, mins,
      focus: FOCI.includes(x.focus) ? x.focus : 'Drill',
      notes: typeof x.notes === 'string' ? x.notes.slice(0, 500) : ''
    };
  }
  function sanitizeStore(p) {
    const out = { settings: {}, plan: {}, log: [], best: { streak: 0, quiz: 0 } };
    if (!p || typeof p !== 'object') return out;
    const s = p.settings && typeof p.settings === 'object' ? p.settings : {};
    for (const k of SETTING_BOOLS) if (typeof s[k] === 'boolean') out.settings[k] = s[k];
    if (hasOwn(G.CLUBS, s.club)) out.settings.club = s.club;
    if (hasOwn(G.SWINGS, s.swing)) out.settings.swing = s.swing;
    if (s.hand === 'l' || s.hand === 'r') out.settings.hand = s.hand;
    if ([0.1, 0.25, 0.5, 1].includes(s.speed)) out.settings.speed = s.speed;
    if (p.plan && typeof p.plan === 'object') for (const k of Object.keys(p.plan)) if (/^w\d-s\d-t\d$/.test(k) && p.plan[k] === true) out.plan[k] = true;
    if (Array.isArray(p.log)) out.log = p.log.slice(0, LOG_MAX).map(sanitizeLogEntry).filter(Boolean);
    if (p.best && typeof p.best === 'object') {
      out.best.streak = Number.isFinite(+p.best.streak) ? clamp(+p.best.streak | 0, 0, 1e6) : 0;
      out.best.quiz = Number.isFinite(+p.best.quiz) ? clamp(+p.best.quiz | 0, 0, QUIZ_ROUND) : 0; // v1.0.2: content-independent bound (D may not be loaded yet)
    }
    return out;
  }
  // v1.0.2: IndexedDB store (larger quota, async, no 5 MB localStorage ceiling). One record ('state') in object
  // store 'kv'. First run migrates the v1.0.x localStorage record, then removes it. Falls back to localStorage
  // when IndexedDB is unavailable (some private modes) and to memory if both fail. All reads are re-sanitized.
  const store = (function () {
    const DB_NAME = 'golfcoach', OS = 'kv', KEY = 'state';
    let data = sanitizeStore(null), db = null, backend = 'memory', t = 0, warned = false, dirty = false;
    function openDb() {
      return new Promise((resolve) => {
        if (!('indexedDB' in window)) { resolve(null); return; }
        let done = false; const finish = (v) => { if (!done) { done = true; resolve(v); } };
        const guard = setTimeout(() => finish(null), 4000); // never hang boot on a stuck open (e.g. blocked upgrade)
        let req;
        try { req = indexedDB.open(DB_NAME, 1); } catch (e) { clearTimeout(guard); finish(null); return; }
        req.onupgradeneeded = () => { try { req.result.createObjectStore(OS); } catch (e) { /* exists */ } };
        req.onsuccess = () => {
          clearTimeout(guard);
          const d = req.result;
          d.onversionchange = () => { d.close(); db = null; backend = 'localstorage'; };
          if (done) { d.close(); return; } finish(d);
        };
        req.onerror = req.onblocked = () => { clearTimeout(guard); finish(null); };
      });
    }
    function idbGet() {
      return new Promise((resolve) => {
        try {
          const r = db.transaction(OS, 'readonly').objectStore(OS).get(KEY);
          r.onsuccess = () => resolve(r.result); r.onerror = () => resolve(undefined);
        } catch (e) { resolve(undefined); }
      });
    }
    function lsGet() {
      try { const raw = window.localStorage.getItem(STORE_KEY); if (raw && raw.length < 600000) return JSON.parse(raw); } catch (e) { /* corrupt/disabled */ }
      return null;
    }
    function warn(err) {
      if (warned) return; warned = true;
      toast('Progress could not be saved' + (err && err.name === 'QuotaExceededError' ? ' — storage is full' : ''));
    }
    function flush() {
      clearTimeout(t); t = 0;
      if (!dirty) return Promise.resolve(true);
      dirty = false;
      const snapshot = JSON.parse(JSON.stringify(data)); // detached copy: later edits can't race the write
      return new Promise((resolve) => {
        if (db) {
          try {
            const tx = db.transaction(OS, 'readwrite');
            tx.objectStore(OS).put(snapshot, KEY);
            tx.oncomplete = () => resolve(true);
            tx.onerror = tx.onabort = () => { warn(tx.error); dirty = true; resolve(false); };
          } catch (e) { warn(e); dirty = true; resolve(false); }
        } else if (backend === 'localstorage') {
          try { window.localStorage.setItem(STORE_KEY, JSON.stringify(snapshot)); resolve(true); } catch (e) { warn(e); resolve(false); }
        } else resolve(false);
      });
    }
    return {
      get data() { return data; },
      get backend() { return backend; },
      async load() {
        db = await openDb();
        if (db) {
          backend = 'indexeddb';
          const v = await idbGet();
          if (v && typeof v === 'object') data = sanitizeStore(v);
          else {
            const legacy = lsGet(); // migrate v1.0.0/v1.0.1 data once
            if (legacy) { data = sanitizeStore(legacy); dirty = true; if (await flush()) { try { window.localStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ } } }
          }
        } else {
          try { window.localStorage.setItem(STORE_KEY + '.probe', '1'); window.localStorage.removeItem(STORE_KEY + '.probe'); backend = 'localstorage'; } catch (e) { backend = 'memory'; }
          const legacy = backend === 'localstorage' ? lsGet() : null;
          if (legacy) data = sanitizeStore(legacy);
        }
      },
      replace(d) { data = sanitizeStore(d); dirty = true; return flush(); },
      save() { dirty = true; clearTimeout(t); t = setTimeout(flush, 300); },
      flush
    };
  })();
  window.addEventListener('pagehide', () => { store.flush(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) store.flush(); }); // mobile may never fire pagehide

  // ================================================================ screen wake lock (v1.0.2)
  // Keeps the phone screen on during tempo practice and running drill timers. Reference-counted; the browser
  // drops the lock when the tab is hidden, so it is re-acquired when the tab becomes visible again.
  const wake = (function () {
    let sentinel = null, want = 0, pendingReq = null;
    async function acquire() {
      if (!('wakeLock' in navigator) || document.hidden || sentinel || pendingReq) return;
      try {
        pendingReq = navigator.wakeLock.request('screen');
        sentinel = await pendingReq;
        sentinel.addEventListener('release', () => { sentinel = null; });
        if (!want) { sentinel.release().catch(() => {}); sentinel = null; } // released while the request was in flight
      } catch (e) { sentinel = null; } finally { pendingReq = null; }
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden && want) acquire(); });
    return {
      hold() { want++; acquire(); },
      release() { want = Math.max(0, want - 1); if (!want && sentinel) { sentinel.release().catch(() => {}); sentinel = null; } },
      get active() { return !!sentinel; }
    };
  })();

  // ================================================================ boot (v1.0.2: async — content JSON + IndexedDB first)
  async function boot() {
    statusEl.textContent = 'Loading…';
    try {
      const [content] = await Promise.all([
        K.load(CONTENT_URL, { clubs: Object.keys(G.CLUBS), swings: Object.keys(G.SWINGS) }),
        store.load()
      ]);
      D = content;
    } catch (e) {
      statusEl.textContent = 'Load failed';
      const p = $('#panel'); p.textContent = '';
      p.append(h('div', { class: 'card' }, h('h2', { text: 'Could not load coaching content' }),
        h('p', { class: 'small', text: String(e && e.message ? e.message : e) }),
        h('button', { class: 'btn primary', type: 'button', text: 'Retry', onclick: () => location.reload() })));
      return;
    }
    startApp();
  }

  function startApp() {
  // ================================================================ stage state
  const engine = G.createEngine();
  let canvas = $('#stage');
  const CAMS = { face: { yaw: 0, pitch: 8 }, dtl: { yaw: 90, pitch: 6 }, three: { yaw: 38, pitch: 14 }, top: { yaw: 0, pitch: 70 } };
  const st0 = store.data.settings;
  const S = {
    t: 0, playing: false, speed: st0.speed || 0.5, loop: st0.loop !== false,
    cam: { yaw: 0, pitch: 8, zoom: 1 }, camGoal: null, camName: 'face', lefty: st0.hand === 'l',
    // v1.0.3: club/hand path now opt-in (the tracer, blur and arrows carry the motion story; saved choices are kept)
    o: { plane: !!st0.plane, spine: st0.spine !== false, angles: !!st0.angles, trail: st0.trail === true,
      ghost: !!st0.ghost, headbox: !!st0.headbox, guides: st0.guides !== false,
      // v1.0.3 teaching layer — on by default for everyone (absent in older saved settings)
      cues: st0.cues !== false, pressure: st0.pressure !== false, dial: st0.dial !== false, blur: st0.blur !== false, tracer: st0.tracer !== false },
    guided: st0.guided !== false, holdUntil: 0, captionSeg: -1,
    speak: !!st0.speak, reduce: st0.reduce != null ? st0.reduce : reducePref,
    mode: 'normal', seg: -1, ghostPose: null, phaseListeners: new Set()
  };
  // v1.0.2: every engine change goes through engineSet so the render worker's engine stays in lock-step
  function engineSet(opts) {
    engine.set(opts);
    renderer.config({ club: engine.clubId, swing: engine.swingId, tempo: engine.tempo });
  }

  // ================================================================ renderers (v1.0.2)
  // Worker path: the canvas is transferred to an OffscreenCanvas; the page posts ~100-byte frame messages.
  // Fallback path (no OffscreenCanvas / worker error / ?noworker): the original main-thread renderer.
  function mainRenderer(cv) {
    const r = G.createRenderer(cv);
    return { kind: 'main', draw(st) { r.draw(st.full); }, setSize(w, hh, d) { r.setSize(w, hh, d); }, config() {}, terminate() {} };
  }
  function workerRenderer(cv) {
    if (!('transferControlToOffscreen' in cv) || typeof Worker === 'undefined' || /[?&]noworker\b/.test(location.search)) return null;
    let w;
    try { w = new Worker(WORKER_URL); } catch (e) { return null; }
    let off;
    try { off = cv.transferControlToOffscreen(); } catch (e) { w.terminate(); return null; }
    w.postMessage({ type: 'init', canvas: off }, [off]);
    const api = {
      kind: 'worker', worker: w,
      draw(st) { w.postMessage({ type: 'frame', t: st.t, cam: { yaw: st.cam.yaw, pitch: st.cam.pitch, zoom: st.cam.zoom }, lefty: st.lefty, o: st.o, reduceBall: st.reduceBall, moving: !!st.moving }); },
      setSize(ww, hh, d) { w.postMessage({ type: 'size', w: ww, h: hh, dpr: d }); },
      config(cfg) { w.postMessage({ type: 'config', cfg }); },
      terminate() { w.terminate(); }
    };
    w.onmessage = (e) => { if (e.data && e.data.type === 'error') fallbackToMain(e.data.message); };
    w.onerror = (e) => { e.preventDefault(); fallbackToMain(e.message); };
    return api;
  }
  let renderer = null;
  function fallbackToMain(reason) {
    if (!renderer || renderer.kind !== 'worker') return;
    renderer.terminate();
    // a transferred canvas can never get a 2D context again → swap in a fresh element
    const fresh = canvas.cloneNode(false);
    canvas.replaceWith(fresh); canvas = fresh;
    bindCanvas(canvas);
    renderer = mainRenderer(canvas);
    pushSize(); kick();
    if (window.console) console.warn('[GolfCoach] render worker disabled, drawing on main thread:', reason);
  }
  function pushSize() {
    const r = canvas.getBoundingClientRect();
    renderer.setSize(r.width, r.height, Math.min(2, window.devicePixelRatio || 1));
  }
  renderer = workerRenderer(canvas) || mainRenderer(canvas);
  engineSet({ club: st0.club || 'iron7', swing: st0.swing || 'full' });

  function persistSettings() {
    Object.assign(store.data.settings, {
      club: engine.clubId, swing: engine.swingId, hand: S.lefty ? 'l' : 'r', speed: S.speed, loop: S.loop,
      speak: S.speak, reduce: S.reduce, guided: S.guided
    }, S.o);
    store.save();
  }

  // ================================================================ render loop
  let raf = 0, lastTs = 0;
  function kick() { if (!raf) { lastTs = performance.now(); raf = requestAnimationFrame(frame); } }
  function frame(ts) {
    raf = 0;
    const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    if (S.mode === 'tempo') S.t = tempo.animTime();
    else if (S.playing) {
      if (S.guided && ts < S.holdUntil) {
        S.slowmo = false; // v1.0.3: holding on a position so the caption can be read; time does not advance
      } else {
        const tl = engine.timeline, seg = engine.segmentAt(S.t);
        // v1.0.3: guided mode slows the downswing→impact window (it lasts ~0.27 s in real time)
        const slow = S.guided && S.speed >= 0.25 && seg >= tl.topIdx && seg <= tl.impIdx; // top → just past impact
        S.slowmo = slow;
        let nt = S.t + dt * S.speed * (slow ? 0.3 : 1);
        if (S.guided && seg + 1 < tl.keys.length) {
          const kt = tl.t[seg + 1];
          if (S.t < kt - 1e-6 && nt >= kt) { nt = kt; S.holdUntil = ts + GUIDED_HOLD_MS; } // stop exactly on the next P-position
        }
        S.t = nt;
        if (S.t >= engine.duration) {
          if (S.loop) { S.t = 0; S.holdUntil = 0; } else { S.t = engine.duration; setPlaying(false); }
        }
      }
    }
    const camMoving = stepCamera(dt);
    render();
    if (S.playing || S.mode === 'tempo' || camMoving || ts < S.holdUntil + 50) kick();
  }
  const GUIDED_HOLD_MS = 1400;
  function stepCamera(dt) {
    if (!S.camGoal) return false;
    const g = S.camGoal, c = S.cam;
    if (S.reduce) { c.yaw = g.yaw; c.pitch = g.pitch; S.camGoal = null; return false; }
    const k = 1 - Math.exp(-dt * 10);
    let dy = ((g.yaw - c.yaw + 540) % 360) - 180;
    c.yaw += dy * k; c.pitch += (g.pitch - c.pitch) * k;
    if (Math.abs(dy) < 0.2 && Math.abs(g.pitch - c.pitch) < 0.2) { c.yaw = g.yaw; c.pitch = g.pitch; S.camGoal = null; return false; }
    return true;
  }

  const hudPhase = $('#hudPhase'), hudMetrics = $('#hudMetrics');
  function render() {
    const fx = engine.fx(S.t); // v1.0.3: pose, look-ahead pose, focus parts, tracer — one bundle per frame
    const P = fx.P, m = fx.m;
    const reduceBall = S.reduce;
    if (reduceBall && P.ball.launched && engine.swingId !== 'putt') { P.ball.pos = engine.setup.ball; fx.tracer = []; } // no flying ball in reduced motion
    // v1.0.2: worker renderers only need the small state; the main renderer gets the solved pose too
    const moving = (S.playing && !(S.guided && performance.now() < S.holdUntil)) || S.mode === 'tempo'; // v1.0.3: blur only while the club really moves
    renderer.draw({ t: S.t, cam: S.cam, lefty: S.lefty, o: S.o, reduceBall, moving,
      full: { fx, P, setup: engine.setup, t: S.t, path: engine.path, m, cam: S.cam, lefty: S.lefty, o: S.o, ghostPose: S.ghostPose, reduce: S.reduce, moving } });
    updateCaption(fx.seg);
    document.body.classList.toggle('quizzing', S.mode === 'quiz'); // hide timeline/scrubber so they can't give the answer away
    document.body.classList.toggle('tempoing', S.mode === 'tempo'); // v1.0.1: show transport as locked during tempo practice
    const seg = engine.segmentAt(S.t);
    if (seg !== S.seg) { S.seg = seg; onPhase(seg); }
    updateHud(m);
    syncScrub();
  }
  // v1.0.3: caption bubble — shown while a guided hold is active or when paused exactly on a P-position
  const captionEl = $('#caption'), slowEl = $('#slowmo');
  function updateCaption(seg) {
    const now = performance.now();
    const onKey = Math.abs(S.t - engine.keyTime(seg)) < 1e-4;
    const show = S.mode === 'normal' && ((S.playing && S.guided && now < S.holdUntil) || (!S.playing && onKey));
    if (show && S.captionSeg !== seg) {
      const k = engine.keys[seg], ph = D.PHASES[k.id] || {};
      captionEl.textContent = '';
      captionEl.append(h('b', { text: k.id + ' · ' + k.name }), h('span', { text: ph.cue || '' }));
      S.captionSeg = seg;
    }
    if (!show) S.captionSeg = -1;
    if (captionEl.hidden === show) { captionEl.hidden = !show; document.body.classList.toggle('captioned', show); }
    const slow = S.playing && S.slowmo && S.mode === 'normal';
    if (slowEl.hidden === slow) slowEl.hidden = !slow;
  }
  function updateHud(m) {
    if (S.mode === 'quiz') { hudMetrics.hidden = true; return; }
    hudMetrics.hidden = false;
    const tr = engine.tempoRatio();
    const rows = [
      ['Spine fwd', fmtDeg(m.spineFwd)], ['Side tilt', fmtDeg(m.spineTilt)], ['Hip turn', fmtDeg(m.hipTurn)],
      ['Shoulder turn', fmtDeg(m.shoulderTurn)], ['X-factor', fmtDeg(m.xFactor)], ['Lead knee', fmtDeg(m.leadKnee)],
      ['Arm–shaft', fmtDeg(m.hinge)], ['Shaft lean', m.shaftLean == null ? '—' : fmtDeg(m.shaftLean)],
      ['Lead weight', Math.round(m.leadWeight) + '%'], ['Tempo', tr.ratio.toFixed(1) + ' : 1']
    ];
    // reuse nodes to avoid layout churn at 60 fps
    if (hudMetrics.childElementCount !== rows.length * 2) {
      hudMetrics.textContent = '';
      rows.forEach(() => { hudMetrics.append(h('dt'), h('dd')); });
    }
    const kids = hudMetrics.children;
    rows.forEach((r, i) => {
      if (kids[i * 2].textContent !== r[0]) kids[i * 2].textContent = r[0];
      if (kids[i * 2 + 1].textContent !== r[1]) kids[i * 2 + 1].textContent = r[1];
    });
  }

  function keyInfo(i) {
    const k = engine.keys[i];
    const ph = D.PHASES[k.id] || {};
    return { k, ph, title: k.id + ' · ' + k.name };
  }
  function onPhase(i) {
    const info = keyInfo(i);
    hudPhase.textContent = S.mode === 'quiz' ? 'Which position is this?' : info.title;
    $$('#timeline button').forEach((b, j) => b.setAttribute('aria-current', j === i ? 'true' : 'false'));
    if (S.speak && S.mode === 'normal' && (!S.playing || S.speed <= 0.25)) speak(info.title.replace('·', '.') + '. ' + (info.ph.cue || ''));
    S.phaseListeners.forEach((fn) => fn(i, info));
  }

  // ================================================================ speech
  function speak(text) {
    if (!('speechSynthesis' in window)) return;
    try { window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = 1; u.lang = 'en-US'; window.speechSynthesis.speak(u); } catch (e) { /* ignore */ }
  }

  // ================================================================ playback controls
  const btnPlay = $('#btnPlay');
  function setPlaying(p) {
    S.playing = !!p && S.mode === 'normal'; // v1.0.1 FIX: was allowed during tempo → kept playing after Stop
    btnPlay.textContent = S.playing ? '❚❚ Pause' : '▶ Play';
    btnPlay.setAttribute('aria-label', S.playing ? 'Pause' : 'Play');
    if (S.playing) { if (S.t >= engine.duration - 1e-3) S.t = 0; kick(); }
  }
  function seek(t) { S.t = clamp(t, 0, engine.duration); kick(); }
  function goKey(i) { if (S.mode === 'tempo') return; S.holdUntil = 0; setPlaying(false); const n = engine.keys.length; seek(engine.keyTime(clamp(i, 0, n - 1))); }
  const locked = () => S.mode === 'quiz' || S.mode === 'tempo'; // v1.0.1 FIX: transport is locked during a quiz round and tempo practice
  function nextKey() {
    if (locked()) return; const i = engine.segmentAt(S.t); goKey(Math.min(engine.keys.length - 1, i + 1)); }
  function prevKey() { if (locked()) return; const i = engine.segmentAt(S.t); const kt = engine.keyTime(i); goKey(S.t > kt + 0.005 ? i : i - 1); }
  btnPlay.addEventListener('click', () => setPlaying(!S.playing));
  $('#btnNext').addEventListener('click', nextKey);
  $('#btnPrev').addEventListener('click', prevKey);
  const stepFrame = (d) => { if (locked()) return; setPlaying(false); seek(S.t + d); };
  $('#btnFwd').addEventListener('click', () => stepFrame(1 / 120));
  $('#btnBack').addEventListener('click', () => stepFrame(-1 / 120));
  const btnLoop = $('#btnLoop');
  function setLoop(v) { S.loop = v; btnLoop.setAttribute('aria-pressed', String(v)); persistSettings(); }
  btnLoop.addEventListener('click', () => setLoop(!S.loop));
  const speedSel = $('#speed');
  speedSel.value = String(S.speed);
  speedSel.addEventListener('change', () => { const v = parseFloat(speedSel.value); if ([0.1, 0.25, 0.5, 1].includes(v)) S.speed = v; persistSettings(); });
  const scrub = $('#scrub');
  scrub.addEventListener('input', () => {
    if (locked()) { syncScrub(true); return; }
    const v = +scrub.value; if (!Number.isFinite(v)) return; // v1.0.1 FIX: NaN guard
    setPlaying(false); seek((v / 1000) * engine.duration);
  });
  function syncScrub(force) {
    if (!force && document.activeElement === scrub) return;
    const v = String(Math.round((S.t / engine.duration) * 1000));
    if (scrub.value !== v) scrub.value = v;
  }

  function buildTimeline() {
    const tl = $('#timeline');
    tl.textContent = '';
    engine.keys.forEach((k, i) => {
      const short = k.name.split(/[—(]/)[0].trim();
      tl.append(h('button', { type: 'button', title: k.name, 'aria-current': 'false', onclick: () => goKey(i) }, k.id, h('small', { text: short })));
    });
    S.seg = -1;
  }

  // ================================================================ camera + orbit
  const camBtns = $$('.cams button');
  function setCam(name) {
    if (!CAMS[name]) return;
    S.camName = name; S.camGoal = Object.assign({}, CAMS[name]);
    // v1.0.1 FIX: the scene is mirrored for left-handers, so "behind the golfer" is the opposite yaw
    if (S.lefty) S.camGoal.yaw = (360 - S.camGoal.yaw) % 360;
    camBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cam === name)));
    kick();
  }
  camBtns.forEach((b) => b.addEventListener('click', () => setCam(b.dataset.cam)));
  const pointers = new Map();
  let pinch = null;
  function bindCanvas(cv) {
  cv.addEventListener('pointerdown', (e) => {
    document.body.classList.add('hint-done'); // v1.0.3: gesture hint has done its job
    try { cv.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: S.cam.zoom }; }
  });
  cv.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size === 1) {
      S.camGoal = null;
      S.cam.yaw = (S.cam.yaw + dx * 0.45 + 360) % 360; // v1.0.1: same drag direction for both hands (presets are mirrored instead)
      S.cam.pitch = clamp(S.cam.pitch + dy * 0.3, -4, 82);
      if (S.camName) { S.camName = ''; camBtns.forEach((b) => b.setAttribute('aria-pressed', 'false')); }
      kick();
    } else if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      S.cam.zoom = clamp(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, pinch.d), 0.6, 2.6); kick();
    }
  });
  const endPtr = (e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null; };
  cv.addEventListener('pointerup', endPtr);
  cv.addEventListener('pointercancel', endPtr);
  // v1.0.2: zoom only with Ctrl/⌘ + wheel (trackpad pinch also arrives as ctrlKey+wheel); a plain wheel scrolls the page
  cv.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    S.cam.zoom = clamp(S.cam.zoom * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.04 : 0.0012)), 0.6, 2.6); kick();
  }, { passive: false });
  // v1.0.1: touch users get touch-specific instructions (pinch-zoom of the canvas is handled by pointer events)
  $('#hint').textContent = window.matchMedia('(pointer: coarse)').matches
    ? 'Drag sideways to orbit · pinch to zoom · tap label for angles'
    : 'Drag to orbit · Ctrl/⌘ + scroll to zoom · double-click to reset';
  // tap the HUD label on phones to show/hide the metric table
  hudPhase.style.pointerEvents = 'auto';
  hudPhase.addEventListener('click', () => document.body.classList.toggle('show-metrics'));
  hudPhase.title = 'Show / hide measurements';
  cv.addEventListener('dblclick', () => { S.cam.zoom = 1; setCam(S.camName || 'face'); });
  }
  bindCanvas(canvas);

  // ================================================================ settings wiring
  const clubSel = $('#club'), swingSel = $('#swing'), handSel = $('#hand');
  const toggleMap = { oPlane: 'plane', oSpine: 'spine', oAngles: 'angles', oTrail: 'trail', oGhost: 'ghost', oHead: 'headbox', oGuides: 'guides',
    oCues: 'cues', oPressure: 'pressure', oDial: 'dial', oBlur: 'blur', oTracer: 'tracer' }; // v1.0.3: teaching layer
  function syncSettingsUI() {
    clubSel.value = engine.clubId;
    const short = engine.club.kind !== 'full';
    swingSel.disabled = short;
    if (short) {
      if (!swingSel.querySelector('option[value="' + engine.swingId + '"]')) swingSel.append(h('option', { value: engine.swingId, text: G.SWINGS[engine.swingId].name }));
    } else $$('option', swingSel).forEach((o) => { if (o.value === 'chip' || o.value === 'putt') o.remove(); });
    swingSel.value = engine.swingId;
    handSel.value = S.lefty ? 'l' : 'r';
    for (const id of Object.keys(toggleMap)) $('#' + id).checked = !!S.o[toggleMap[id]];
    $('#oSpeak').checked = S.speak; $('#oReduce').checked = S.reduce; $('#oGuided').checked = S.guided;
    document.body.classList.toggle('reduce', S.reduce);
    btnLoop.setAttribute('aria-pressed', String(S.loop));
    speedSel.value = String(S.speed);
  }
  function setClubSwing(club, swing, keepTime) {
    if (S.mode === 'tempo' && tempo.running) { // v1.0.1 FIX: restart tempo so period/beat times match the new timeline
      if (club) engineSet({ club }); if (swing) engineSet({ swing });
      tempo.start(tempo.preset, true); syncSettingsUI(); persistSettings(); clubListeners.forEach((fn) => fn()); return;
    }
    const opts = {};
    if (club) opts.club = club;
    if (swing) opts.swing = swing;
    engineSet(opts);
    S.ghostPose = engine.poseAt(0);
    if (!keepTime) S.t = 0;
    S.t = clamp(S.t, 0, engine.duration);
    buildTimeline();
    syncSettingsUI();
    persistSettings();
    clubListeners.forEach((fn) => fn());
    kick();
  }
  const clubListeners = new Set();
  clubSel.addEventListener('change', () => setClubSwing(clubSel.value, null));
  swingSel.addEventListener('change', () => setClubSwing(null, swingSel.value));
  handSel.addEventListener('change', () => {
    S.lefty = handSel.value === 'l'; persistSettings(); clubListeners.forEach((fn) => fn());
    setCam(S.camName || 'face'); // v1.0.1 FIX: re-aim the current preset for the new handedness
  });
  for (const id of Object.keys(toggleMap)) {
    $('#' + id).addEventListener('change', (e) => { S.o[toggleMap[id]] = e.target.checked; persistSettings(); kick(); });
  }
  $('#oSpeak').addEventListener('change', (e) => { S.speak = e.target.checked; if (S.speak) speak('Spoken coach on.'); else if ('speechSynthesis' in window) window.speechSynthesis.cancel(); persistSettings(); });
  $('#oGuided').addEventListener('change', (e) => { S.guided = e.target.checked; S.holdUntil = 0; persistSettings(); kick(); });
  $('#oReduce').addEventListener('change', (e) => { S.reduce = e.target.checked; document.body.classList.toggle('reduce', S.reduce); persistSettings(); kick(); });

  function applyPreset(p) {
    if (!p) return;
    if (S.mode === 'tempo') tempo.stop();
    setClubSwing(p.club, p.swing);
    ['plane', 'spine', 'angles', 'trail', 'headbox', 'guides'].forEach((k) => { if (k in p) S.o[k] = !!p[k]; });
    syncSettingsUI();
    setCam(p.cam === 'top' ? 'top' : p.cam === 'dtl' ? 'dtl' : p.cam === 'three' ? 'three' : 'face');
    goKey(p.phase || 0);
    if (!p.phase && !S.reduce) setPlaying(true);
    if (isNarrow()) $('.stage-col').scrollIntoView({ behavior: S.reduce ? 'auto' : 'smooth', block: 'start' });
  }

  // ================================================================ keyboard
  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || e.altKey || e.ctrlKey || e.metaKey) return;
    if (tag === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return;
    if (e.target && e.target.getAttribute && e.target.getAttribute('role') === 'tab' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      // v1.0.1 FIX: WAI-ARIA tablist arrow navigation (previously moved the swing phase)
      e.preventDefault();
      const tabs = $$('.tabs button'); const i = tabs.indexOf(e.target);
      const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      n.focus(); showTab(n.dataset.tab); return;
    }
    if (S.mode === 'quiz' && !/^[1-4]$/.test(e.key)) return; // v1.0.1 FIX: no shortcut may reveal the quiz answer
    switch (e.key) {
      case ' ': e.preventDefault(); setPlaying(!S.playing); break;
      case 'ArrowRight': e.preventDefault(); nextKey(); break;
      case 'ArrowLeft': e.preventDefault(); prevKey(); break;
      case '.': stepFrame(1 / 120); break;
      case ',': stepFrame(-1 / 120); break;
      case '1': setCam('face'); break; case '2': setCam('dtl'); break;
      case '3': setCam('three'); break; case '4': setCam('top'); break;
      case 'l': case 'L': setLoop(!S.loop); break;
      case 'p': case 'P': S.o.plane = !S.o.plane; syncSettingsUI(); persistSettings(); kick(); break;
      case 't': case 'T': S.o.trail = !S.o.trail; syncSettingsUI(); persistSettings(); kick(); break;
      case 'g': case 'G': S.o.ghost = !S.o.ghost; syncSettingsUI(); persistSettings(); kick(); break;
      case 'm': case 'M': S.o.cues = !S.o.cues; syncSettingsUI(); persistSettings(); kick(); break; // v1.0.3
      default: break;
    }
  });

  // ================================================================ tempo trainer (Web Audio clock drives the animation)
  const tempo = (function () {
    const COUNT_IN = 1.5; // v1.0.5: three soft ticks (one per half second) before the first swing so a beginner can find the rhythm
    let ac = null, running = false, start = 0, period = 0, timer = 0, nextCycle = 0, beep = true, gap = 2.5, preset = null;
    const beatEl = $('#tempoBeat'), dots = $$('#tempoBeat i');
    const now = () => (ac ? ac.currentTime : performance.now() / 1000);
    const live = new Set(); // v1.0.4 FIX: beeps scheduled up to 200 ms ahead kept sounding after Stop / preset change
    function silence() { live.forEach((o) => { try { o.stop(); } catch (err) { /* already ended */ } }); live.clear(); }
    function tone(at, freq, dur) {
      if (!ac || !beep) return;
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.35, at + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      o.connect(g).connect(ac.destination); o.start(at); o.stop(at + dur + 0.02);
      live.add(o); o.onended = () => live.delete(o);
    }
    function beatsInCycle() { const tl = engine.timeline; return [tl.t[0], tl.t[tl.topIdx], tl.t[tl.impIdx]]; }
    function schedule() {
      const horizon = now() + 0.2;
      while (start + nextCycle * period < horizon) {
        const c0 = start + nextCycle * period;
        const b = beatsInCycle();
        tone(c0 + b[0], 660, 0.09); tone(c0 + b[1], 660, 0.09); tone(c0 + b[2], 990, 0.12);
        nextCycle++;
      }
      // visual beat
      const el = now() - start, ph = el < 0 ? -1 : el % period, b = beatsInCycle();
      dots.forEach((d, i) => d.classList.toggle('on', ph >= b[i] && ph < b[i] + 0.12));
    }
    return {
      get running() { return running; },
      get preset() { return preset; },
      set beep(v) { beep = !!v; }, get beep() { return beep; },
      set gap(v) { gap = clamp(+v || 2.5, 0.8, 6); if (running) { period = engine.duration + gap; start = now() + 0.15; nextCycle = 0; } }, get gap() { return gap; }, // v1.0.1: re-phase without rebuilding the engine
      animTime() { if (!running) return S.t; const el = now() - start; if (el < 0) return 0; return Math.min(el % period, engine.duration); }, // v1.0.1 FIX: clamp pre-roll
      start(p, keepClub) {
        if (!p) return;
        preset = p;
        if (!ac) { try { const AC = window.AudioContext || window.webkitAudioContext; if (AC) ac = new AC(); } catch (e) { ac = null; } }
        if (ac && ac.state === 'suspended') ac.resume().catch(() => {});
        // keepClub: user just picked a club while tempo runs — honour it (ratio still applies)
        const wantClub = keepClub ? engine.clubId : p.ratio === 2 ? 'putter' : (engine.club.kind === 'full' ? engine.clubId : 'iron7');
        const wantSwing = keepClub ? engine.swingId : p.ratio === 2 ? 'putt' : (engine.club.kind === 'full' ? engine.swingId : 'full');
        engineSet({ club: wantClub, swing: wantSwing, tempo: { back: p.back / 30, down: p.down / 30 } });
        S.ghostPose = engine.poseAt(0); buildTimeline(); syncSettingsUI();
        period = engine.duration + gap;
        silence();
        const fresh = !running; // count in only on a fresh start; changing preset while running re-phases immediately
        start = now() + (fresh ? COUNT_IN : 0.15); nextCycle = 0;
        if (fresh) for (let i = 0; i < 3; i++) tone(start - COUNT_IN + i * (COUNT_IN / 3), 440, 0.05);
        if (!running) wake.hold(); // v1.0.2: keep the screen on while practising to the beat (restart doesn't double-hold)
        running = true; S.mode = 'tempo'; setPlaying(false);
        clearInterval(timer); timer = setInterval(schedule, 25);
        beatEl.hidden = false; kick();
      },
      stop() {
        if (!running) return;
        running = false; clearInterval(timer); timer = 0; silence();
        wake.release();
        if (ac) ac.suspend().catch(() => {});
        engineSet({ tempo: null }); S.ghostPose = engine.poseAt(0); buildTimeline();
        S.mode = 'normal'; S.t = 0; beatEl.hidden = true; kick();
        tempoListeners.forEach((fn) => fn());
      }
    };
  })();
  const tempoListeners = new Set();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (tempo.running) tempo.stop(); setPlaying(false); if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } // v1.0.1: also silence speech
  });

  // ================================================================ panels
  const panel = $('#panel');
  let cleanups = [];
  function cleanup() { cleanups.forEach((fn) => { try { fn(); } catch (e) { /* ignore */ } }); cleanups = []; S.phaseListeners.clear(); clubListeners.clear(); tempoListeners.clear(); }
  let currentTab = 'learn';
  const TABS = { learn: panelLearn, setup: panelSetup, drills: panelDrills, tempo: panelTempo, faults: panelFaults, plan: panelPlan, challenge: panelChallenge };
  function showTab(name, arg) {
    if (!hasOwn(TABS, name)) name = 'learn'; // v1.0.4 FIX: prototype keys
    if (currentTab === 'tempo' && name !== 'tempo') tempo.stop();
    if (currentTab === 'challenge' && name !== 'challenge') { S.mode = 'normal'; S.seg = -1; }
    cleanup();
    currentTab = name;
    $$('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
    panel.setAttribute('aria-labelledby', 'tab-' + name);
    panel.textContent = '';
    TABS[name](arg);
    S.seg = -1; kick();
    if (history.replaceState) history.replaceState(null, '', '#' + name);
  }
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if (hasOwn(TABS, t) && t !== currentTab) showTab(t); });

  function proCard(id, full) {
    const p = D.PROS[id]; if (!p) return null;
    const initials = p.who.split(' ').map((w) => w[0]).join('');
    return h('div', { class: 'pro' }, h('div', { class: 'av', 'aria-hidden': 'true', text: initials }),
      h('div', null, h('div', null, h('b', { text: p.who }), ' ', h('span', { class: 'src', text: '— ' + p.source })),
        h('div', { class: 'small', text: p.idea }), full ? h('div', { class: 'small muted', text: 'Try it: ' + p.apply }) : null));
  }

  // ---------------------------------------------------------------- 01 Learn
  function panelLearn() {
    const title = h('h2'), cue = h('div', { class: 'cue' }), checks = h('ul', { class: 'checks' });
    const tip = h('p', { class: 'note' }), bad = h('p', { class: 'note bad' }), pro = h('div');
    const card = h('div', { class: 'card' },
      h('div', { class: 'eyebrow', text: 'Coach\'s corner' }), title, cue, checks, tip, bad, pro,
      h('div', { class: 'row between', style: 'margin-top:12px' },
        h('button', { class: 'btn', type: 'button', onclick: prevKey, text: '← Previous lesson' }),
        h('button', { class: 'btn', type: 'button', onclick: () => { const i = engine.segmentAt(S.t); const info = keyInfo(i); speak(info.title + '. ' + (info.ph.cue || '') + ' ' + (info.ph.checks || []).join('. ')); }, text: '🔊 Read aloud' }),
        h('button', { class: 'btn primary', type: 'button', onclick: nextKey, text: 'Next lesson →' })));
    function fill(i, info) {
      const ph = info.ph;
      title.textContent = info.title;
      cue.textContent = ph.cue || '';
      checks.textContent = '';
      (ph.checks || []).forEach((c) => checks.append(h('li', { text: c })));
      tip.textContent = ''; tip.append(h('b', { text: 'Coach tip' }), ph.tip || '');
      bad.textContent = ''; bad.append(h('b', { text: 'Common mistake' }), ph.mistake || '');
      pro.textContent = ''; append(pro, proCard(ph.pro, true));
    }
    S.phaseListeners.add(fill);
    const how = h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'How to use the studio' }),
      h('ul', { class: 'small', style: 'margin:6px 0;padding-left:18px' },
        h('li', { text: 'Step position-to-position with ⏮ ⏭ or the P1–P10 buttons; scrub for in-between frames.' }),
        h('li', { text: 'Switch camera: Face-on (1), Down-the-line (2), ¾ (3), Overhead (4). Drag the figure to orbit.' }),
        h('li', { text: 'Turn on the swing plane, angle labels and address ghost to compare your own video side-by-side.' }),
        h('li', { text: 'Guided playback pauses on every position with a caption and slows the strike down — turn it off in Training setup for a continuous swing.' }),
        h('li', { text: 'Shortcuts: Space play/pause · ←/→ positions · , . frame step · L loop · P plane · T path · G ghost · M motion cues.' })));
    // v1.0.3: legend for the teaching layer
    const legend = h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'How to read the animation' }),
      h('ul', { class: 'legend' },
        h('li', null, h('i', { class: 'sw gold' }), h('b', { text: 'Gold glow' }), ' — the body part to watch in this part of the swing.'),
        h('li', null, h('i', { class: 'sw green' }), h('b', { text: 'Arrows' }), ' — where the hands, hips and shoulders are moving right now. No arrow means that part is still.'),
        h('li', null, h('i', { class: 'sw heat' }), h('b', { text: 'Foot pads' }), ' — pressure under each foot. Bigger and warmer means more weight.'),
        h('li', null, h('i', { class: 'sw blue' }), h('b', { text: 'Top-view dial' }), ' — hip line (blue) and shoulder line (green) seen from above, against the dashed target line.'),
        h('li', null, h('i', { class: 'sw white' }), h('b', { text: 'Blur, ring and tracer' }), ' — club speed, the moment of impact and the ball\'s flight.')));
    const pros = h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'Pro corner' }),
      h('h2', { text: 'Advice from the great teachers' }),
      h('p', { class: 'small muted', text: 'Each card paraphrases a principle from the named book and turns it into something you can practise today.' }),
      Object.keys(D.PROS).map((id) => proCard(id, true)));
    panel.append(card, legend, how, pros);
    const i = engine.segmentAt(S.t); fill(i, keyInfo(i));
  }

  // ---------------------------------------------------------------- 02 Setup
  function panelSetup() {
    setPlaying(false); goKey(0);
    if (!S.o.spine) { S.o.spine = true; syncSettingsUI(); }
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Club' });
    Object.values(G.CLUBS).forEach((c) => chips.append(h('button', { type: 'button', 'data-club': c.id, 'aria-pressed': String(c.id === engine.clubId), text: c.name.replace(' (PW / 9-iron)', ''), onclick: () => { setClubSwing(c.id, null); goKey(0); } })));
    const tbody = h('tbody');
    const table = h('table', { class: 'spec' }, h('thead', null, h('tr', null, h('th', { text: 'Checkpoint' }), h('th', { text: 'Target (spec)' }), h('th', { text: 'Model' }))), tbody);
    const diagram = h('canvas', { class: 'diagram', role: 'img', 'aria-label': 'Overhead stance diagram: feet, ball position and target line' });
    const thought = h('p', { class: 'note' });
    const camRow = h('div', { class: 'row' },
      h('button', { class: 'btn small', type: 'button', onclick: () => setCam('face'), text: 'Face-on view' }),
      h('button', { class: 'btn small', type: 'button', onclick: () => setCam('dtl'), text: 'Down-the-line view' }),
      h('button', { class: 'btn small', type: 'button', onclick: () => setCam('top'), text: 'Overhead view' }),
      h('button', { class: 'btn small', type: 'button', onclick: () => { goKey(engine.timeline.impIdx); }, text: 'Show impact' }),
      h('button', { class: 'btn small', type: 'button', onclick: () => goKey(0), text: 'Show address' }));
    function row(label, spec, model) { return h('tr', null, h('th', { text: label }), h('td', { text: spec }), h('td', { class: 'model', text: model == null ? '—' : model })); }
    function fill() {
      $$('button', chips).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.club === engine.clubId)));
      const c = engine.club, sp = D.SPECS[c.id] || {};
      const P0 = engine.poseAt(engine.keyTime(0)), m0 = engine.measure(P0);
      const Pi = engine.poseAt(engine.keyTime(engine.timeline.impIdx)), mi = engine.measure(Pi);
      const ballIn = mToIn(engine.setup.ball.x);
      tbody.textContent = '';
      [
        row('Club length / lie', c.lenIn + ' in (' + Math.round(c.len * 100) + ' cm) · ' + c.lie + '° lie',
          'shaft ' + Math.round(90 - Math.abs(Math.atan2(engine.setup.dirA.z, -engine.setup.dirA.y) * 180 / Math.PI)) + '° at address'),
        row('Stance width', sp.stance, Math.round(mToIn(c.stance)) + ' in ankles'),
        row('Ball position', sp.ball, Math.abs(ballIn) < 0.3 ? 'centre' : Math.abs(ballIn).toFixed(1) + ' in ' + (ballIn > 0 ? 'fwd' : 'back')),
        row('Weight (lead / trail)', sp.weight, Math.round(m0.leadWeight) + ' / ' + Math.round(100 - m0.leadWeight)),
        row('Forward bend (hips)', sp.bend, fmtDeg(m0.spineFwd)),
        row('Spine tilt away', sp.tilt, fmtDeg(m0.spineTilt)),
        row('Knee flex', sp.knee, fmtDeg(m0.leadKnee)),
        row('Shaft lean at address', sp.leanA, m0.shaftLean == null ? '—' : fmtDeg(m0.shaftLean)),
        row('Shaft lean at impact', sp.leanI, mi.shaftLean == null ? '—' : fmtDeg(mi.shaftLean)),
        // v1.0.2: measured butt-of-grip → thigh gap (the model is solved to this spec; 1 fist ≈ 4 in)
        row('Hands from thighs', sp.hands, (mToIn(m0.handGap)).toFixed(1) + ' in ≈ ' + (mToIn(m0.handGap) / 4).toFixed(1) + ' fists'),
        row('Strike', sp.strike, null)
      ].forEach((r) => tbody.append(r));
      thought.textContent = ''; thought.append(h('b', { text: 'Swing thought — ' + c.name }), sp.thought || '');
      drawDiagram();
    }
    function drawDiagram() {
      const r = diagram.getBoundingClientRect(); const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.max(280, r.width | 0), H = Math.max(150, r.height | 0);
      diagram.width = W * dpr; diagram.height = H * dpr;
      const x = diagram.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.fillStyle = '#0f1620'; x.fillRect(0, 0, W, H);
      const c = engine.club, b = engine.setup.ball;
      const sc = Math.min(W / 1.9, H / 1.25), cx = W / 2, cy = H * 0.26;
      const flip = S.lefty ? -1 : 1;
      const X = (wx) => cx + wx * sc * flip, Y = (wz) => cy + wz * sc;
      // target line & arrow
      x.strokeStyle = 'rgba(255,255,255,.25)'; x.setLineDash([6, 6]); x.beginPath(); x.moveTo(X(-0.9), Y(b.z)); x.lineTo(X(0.9), Y(b.z)); x.stroke(); x.setLineDash([]);
      x.fillStyle = 'rgba(255,255,255,.6)'; x.font = '600 12px system-ui, sans-serif';
      x.textAlign = S.lefty ? 'left' : 'right'; x.fillText(S.lefty ? '← Target' : 'Target →', X(0.9), Y(b.z) - 8); // v1.0.1: simplified
      // alignment sticks
      x.strokeStyle = '#ff9f43'; x.lineWidth = 3; x.beginPath(); x.moveTo(X(-0.8), Y(0.25)); x.lineTo(X(0.8), Y(0.25)); x.stroke();
      x.beginPath(); x.moveTo(X(-0.8), Y(b.z + 0.2)); x.lineTo(X(0.8), Y(b.z + 0.2)); x.stroke(); x.lineWidth = 1;
      // centre line
      x.strokeStyle = 'rgba(147,197,253,.5)'; x.setLineDash([3, 4]); x.beginPath(); x.moveTo(X(0), Y(-0.05)); x.lineTo(X(0), Y(b.z + 0.1)); x.stroke(); x.setLineDash([]);
      // feet (lead flared ~20°, trail ~10°)
      function foot(cxw, flare) {
        x.save(); x.translate(X(cxw), Y(0.06)); x.rotate(flare * flip * Math.PI / 180);
        x.fillStyle = '#f1f1ee'; x.beginPath(); x.ellipse(0, 0, 0.05 * sc, 0.135 * sc, 0, 0, Math.PI * 2); x.fill(); x.restore();
      }
      foot(c.stance / 2 + 0.03, -18); foot(-c.stance / 2 + 0.01, -8);
      // ball
      x.fillStyle = '#fff'; x.beginPath(); x.arc(X(b.x), Y(b.z), Math.max(4, 0.03 * sc), 0, Math.PI * 2); x.fill();
      x.strokeStyle = 'rgba(255,255,255,.35)'; x.beginPath(); x.moveTo(X(b.x), Y(b.z)); x.lineTo(X(b.x), Y(0.2)); x.stroke();
      // labels
      x.fillStyle = '#9aa7ba'; x.textAlign = 'center'; x.font = '12px system-ui, sans-serif';
      x.fillText('Stance ' + Math.round(mToIn(c.stance)) + ' in (ankles)', X(0), Y(-0.1) + 4);
      x.fillText((D.SPECS[c.id] || {}).ball || '', W / 2, H - 10);
      x.textAlign = 'left'; x.fillStyle = '#ff9f43'; x.fillText('Alignment sticks: feet line ∥ target line', 8, 16);
    }
    clubListeners.add(fill);
    const ro = new ResizeObserver(() => drawDiagram()); ro.observe(diagram); cleanups.push(() => ro.disconnect());
    const grip = h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'Grip' }), h('h2', { text: 'Build a neutral grip' }),
      h('ol', { class: 'steps' }, D.GRIP.steps.map((s) => h('li', { text: s }))),
      h('h3', { text: 'Grip styles' }), h('ul', { class: 'small', style: 'padding-left:18px;margin:4px 0' }, D.GRIP.styles.map((s) => h('li', null, h('b', { text: s.name + ': ' }), s.note))),
      h('h3', { text: 'Grip faults and what they do' }), h('ul', { class: 'small', style: 'padding-left:18px;margin:4px 0' }, D.GRIP.faults.map((s) => h('li', null, h('b', { text: s.name + ' — ' }), s.result))),
      proCard('hogan', true));
    const posture = h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'Posture routine' }), h('h2', { text: 'Six steps to an athletic setup' }),
      h('ol', { class: 'steps' }, D.POSTURE.map((s) => h('li', { text: s }))),
      h('button', { class: 'btn', type: 'button', onclick: () => applyPreset({ club: engine.clubId, swing: engine.swingId, cam: 'dtl', spine: true, phase: 0 }), text: 'Show posture down-the-line' }));
    panel.append(h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'Tech specs' }), h('h2', { text: 'Stance & form by club' }), chips,
      h('p', { class: 'small muted', text: 'Targets are typical beginner teaching ranges (men\'s standard clubs; women\'s are about an inch shorter). The Model column is measured live from the animated golfer.' }),
      table, thought, camRow), h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'Overhead stance map' }), diagram), grip, posture);
    fill();
  }

  // ---------------------------------------------------------------- 03 Drills
  function panelDrills(openId) {
    let filter = 'All';
    const listBox = h('div', { class: 'list' });
    const cats = ['All', 'Setup', 'Full swing', 'Short game', 'Putting'];
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Drill category' });
    cats.forEach((c) => chips.append(h('button', { type: 'button', 'aria-pressed': String(c === filter), text: c, onclick: () => { filter = c; $$('button', chips).forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === c))); list(); } })));
    const host = h('div');
    const lvl = (l) => h('span', { class: 'badge ' + (l === 'Rookie' ? 'r' : l === 'Club' ? 'c' : 'p'), text: l });
    function list() {
      listBox.textContent = '';
      D.DRILLS.filter((d) => filter === 'All' || d.cat === filter).forEach((d) => {
        listBox.append(h('button', { class: 'item', type: 'button', onclick: () => detail(d) },
          h('span', { class: 't', text: d.name }), lvl(d.level),
          h('span', { class: 'm', text: d.cat + ' · ' + d.mins + ' min · ' + d.reps + ' — ' + d.goal })));
      });
    }
    function detail(d) {
      host.textContent = '';
      let reps = 0, secs = 0, tid = 0;
      const repEl = h('span', { text: '0' }), timeEl = h('span', { class: 'timer', text: '0:00' });
      const fmt = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      const tbtn = h('button', { class: 'btn', type: 'button', text: 'Start timer' });
      tbtn.addEventListener('click', () => {
        if (tid) { clearInterval(tid); tid = 0; wake.release(); tbtn.textContent = 'Resume timer'; return; }
        wake.hold(); // v1.0.2: screen stays on while the drill timer runs
        const t0 = Date.now() - secs * 1000;
        tid = setInterval(() => { secs = Math.floor((Date.now() - t0) / 1000); timeEl.textContent = fmt(secs); }, 250);
        tbtn.textContent = 'Pause timer';
      });
      const stopTimer = () => { if (tid) { clearInterval(tid); tid = 0; wake.release(); } };
      cleanups.push(stopTimer);
      host.append(h('div', { class: 'card' },
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { stopTimer(); host.textContent = ''; listWrap.hidden = false; }, text: '← All drills' }),
        h('div', { class: 'eyebrow', style: 'margin-top:8px', text: d.cat + ' drill' }), h('h2', null, d.name, ' ', lvl(d.level)),
        h('p', null, h('b', { text: 'Goal: ' }), d.goal), h('p', { class: 'small' }, h('b', { text: 'Setup: ' }), d.setup),
        h('ol', { class: 'steps' }, d.steps.map((s) => h('li', { text: s }))),
        h('p', { class: 'note' }, h('b', { text: 'Feel' }), d.cue), h('p', { class: 'note' }, h('b', { text: 'Check' }), d.check),
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', type: 'button', onclick: () => applyPreset(d.preset), text: '▶ Watch demo' })),
        h('h3', { text: 'Practice' }),
        h('div', { class: 'row between' },
          h('div', { class: 'counter' }, h('button', { class: 'btn', type: 'button', 'aria-label': 'Remove a rep', onclick: () => { reps = Math.max(0, reps - 1); repEl.textContent = reps; }, text: '−' }),
            repEl, h('button', { class: 'btn', type: 'button', 'aria-label': 'Add a rep', onclick: () => { reps++; repEl.textContent = reps; }, text: '+' }), h('span', { class: 'small muted', text: 'target ' + d.reps })),
          h('div', { class: 'row' }, timeEl, tbtn)),
        h('div', { class: 'row end', style: 'margin-top:10px' }, h('button', { class: 'btn', type: 'button', text: 'Save to practice log', onclick: () => {
          // v1.0.4 FIX: no timer run -> use the drill's suggested minutes (Math.max(1, …) || d.mins never fell back, so 1 min was logged)
          const e = sanitizeLogEntry({ date: todayISO(), mins: secs >= 30 ? Math.max(1, Math.round(secs / 60)) : d.mins, focus: d.cat === 'Putting' ? 'Putting' : d.cat === 'Short game' ? 'Chipping' : 'Drill', notes: d.name + (reps ? ' — ' + reps + ' reps' : '') });
          if (addLog(e)) toast('Saved to your practice log'); // v1.0.1 FIX: sorted + capped via addLog
        } }))));
      listWrap.hidden = true;
      host.scrollIntoView({ block: 'nearest' });
    }
    const listWrap = h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'Drill library' }), h('h2', { text: 'Pro-tested practice drills' }),
      h('p', { class: 'small muted', text: 'Each drill links to a demo on the stage. Start with Rookie drills, then progress.' }), chips, h('div', { style: 'height:8px' }), listBox);
    panel.append(host, listWrap);
    list();
    if (openId) { const d = D.DRILLS.find((x) => x.id === openId); if (d) detail(d); }
  }

  // ---------------------------------------------------------------- 04 Tempo
  function panelTempo() {
    const PRESETS = [
      { id: '21/7', back: 21, down: 7, ratio: 3, label: '21/7 · fast' }, { id: '24/8', back: 24, down: 8, ratio: 3, label: '24/8 · tour average' },
      { id: '27/9', back: 27, down: 9, ratio: 3, label: '27/9 · smooth' }, { id: '30/10', back: 30, down: 10, ratio: 3, label: '30/10 · beginner' },
      { id: '14/7', back: 14, down: 7, ratio: 2, label: '14/7 · short putts' }, { id: '16/8', back: 16, down: 8, ratio: 2, label: '16/8 · putting' },
      { id: '18/9', back: 18, down: 9, ratio: 2, label: '18/9 · long putts' }
    ];
    let sel = tempo.preset || PRESETS[3];
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Tempo preset' });
    PRESETS.forEach((p) => chips.append(h('button', { type: 'button', 'aria-pressed': String(p.id === sel.id), text: p.label, onclick: () => { sel = p; $$('button', chips).forEach((b, i) => b.setAttribute('aria-pressed', String(PRESETS[i].id === p.id))); info(); if (tempo.running) tempo.start(sel); } })));
    const startBtn = h('button', { class: 'btn primary', type: 'button' });
    const readout = h('p', { class: 'small' });
    function info() {
      readout.textContent = 'Backswing ' + (sel.back / 30).toFixed(2) + ' s · downswing ' + (sel.down / 30).toFixed(2) + ' s · ratio ' + sel.ratio + ':1 (frames at 30 fps).';
      startBtn.textContent = tempo.running ? '■ Stop' : '▶ Start tempo';
    }
    startBtn.addEventListener('click', () => { if (tempo.running) tempo.stop(); else tempo.start(sel); info(); });
    tempoListeners.add(info);
    const beepCb = h('input', { type: 'checkbox', id: 'tBeep' }); beepCb.checked = tempo.beep;
    beepCb.addEventListener('change', () => { tempo.beep = beepCb.checked; });
    const gapSel = h('select', { id: 'tGap', 'aria-label': 'Pause between reps' },
      [['1.5', '1.5 s'], ['2.5', '2.5 s'], ['4', '4 s']].map(([v, t]) => h('option', { value: v, text: t })));
    gapSel.value = String(tempo.gap); gapSel.addEventListener('change', () => { tempo.gap = parseFloat(gapSel.value); });
    panel.append(h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'Tempo trainer' }), h('h2', { text: 'Swing to the beat' }),
      h('p', { class: 'small', text: 'Three tones per rep: tone 1 — start the takeaway, tone 2 — arrive at the top, tone 3 (higher) — impact. The golfer on the stage swings to the same clock.' }),
      chips, readout,
      h('div', { class: 'row', style: 'margin-top:8px' }, startBtn,
        h('label', { class: 'row small' }, beepCb, 'Audio tones'),
        h('label', { class: 'row small' }, 'Pause between reps', gapSel)),
      proCard('novosel', true)),
      h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'How to practise tempo' }),
        h('ol', { class: 'steps small' },
          h('li', { text: 'Start with 30/10 and rehearse swings without a ball, matching the three tones.' }),
          h('li', { text: 'When it feels natural, hit balls with a 7-iron at the same beat.' }),
          h('li', { text: 'Move to 27/9 or 24/8 when your contact stays solid — faster tempo, same ratio.' }),
          h('li', { text: 'For putting and short chips use 2:1. The putter swings back on "one" and strikes on "two".' }),
          h('li', { text: 'Use earphones on the range and keep the volume low.' })),
        proCard('bjones', true)));
    info();
  }

  // ---------------------------------------------------------------- 05 Faults
  function panelFaults() {
    const box = h('div', { class: 'list' });
    D.FAULTS.forEach((f) => {
      box.append(h('details', { class: 'acc' }, h('summary', { text: f.name }),
        h('p', { class: 'small' }, h('b', { text: 'What you see: ' }), f.see),
        h('b', { class: 'small', text: 'Likely causes' }), h('ul', { class: 'small' }, f.causes.map((c) => h('li', { text: c }))),
        h('b', { class: 'small', text: 'Fix' }), h('ul', { class: 'small' }, f.fix.map((c) => h('li', { text: c }))),
        h('div', { class: 'row' }, h('button', { class: 'btn small primary', type: 'button', onclick: () => applyPreset(f.preset), text: '▶ Show me' }),
          f.drills.map((id) => { const d = D.DRILLS.find((x) => x.id === id); return d ? h('button', { class: 'btn small', type: 'button', onclick: () => showTab('drills', id), text: 'Drill: ' + d.name }) : null; }))));
    });
    panel.append(h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'Fault finder' }), h('h2', { text: 'Fix your most common miss' }),
      h('p', { class: 'small muted', text: '* Directions are for a right-handed golfer; reverse them if you play left-handed. Fix one fault at a time, starting with grip and setup.' }), box));
  }

  // ---------------------------------------------------------------- 06 Plan + practice log
  function panelPlan() {
    const plan = store.data.plan;
    const total = D.PLAN.reduce((n, w) => n + w.sessions.reduce((m, s) => m + s.tasks.length, 0), 0);
    const bar = h('i'); const pct = h('span', { class: 'small muted' });
    function prog() { const done = Object.keys(plan).length; const p = Math.round((done / total) * 100); bar.style.width = p + '%'; pct.textContent = done + ' of ' + total + ' tasks · ' + p + '%'; }
    const weeks = D.PLAN.map((w) => h('details', { class: 'acc', open: w.week === 1 ? true : null }, h('summary', { text: 'Week ' + w.week + ' — ' + w.theme }),
      w.sessions.map((s, si) => h('div', { style: 'margin:8px 0' }, h('b', { class: 'small', text: s.name }),
        s.tasks.map((t, ti) => {
          const key = 'w' + w.week + '-s' + si + '-t' + ti;
          const cb = h('input', { type: 'checkbox', id: 'pl-' + key }); cb.checked = !!plan[key];
          const row = h('label', { class: 'task' + (cb.checked ? ' done' : ''), for: 'pl-' + key }, cb, h('span', { text: t }));
          cb.addEventListener('change', () => { if (cb.checked) plan[key] = true; else delete plan[key]; row.classList.toggle('done', cb.checked); store.save(); prog(); });
          return row;
        })))));
    // log form
    const fDate = h('input', { type: 'date', value: todayISO(), max: todayISO(), required: true });
    const fMins = h('input', { type: 'number', min: '1', max: '600', value: '30', inputmode: 'numeric' });
    const fFocus = h('select', null, FOCI.map((f) => h('option', { value: f, text: f })));
    const fNotes = h('textarea', { maxlength: '500', placeholder: 'What worked? What will you practise next time?' });
    const list = h('div'); const totals = h('div', { class: 'stats' });
    let shown = 60; // v1.0.5: page the log (was a hard 60-entry cut-off that hid older sessions)
    function renderLog() {
      const log = store.data.log;
      list.textContent = '';
      if (!log.length) list.append(h('p', { class: 'small muted', text: 'No sessions yet — log your first practice above.' }));
      log.slice(0, shown).forEach((e) => list.append(h('div', { class: 'log-entry' },
        h('div', null, h('b', { text: e.date }), ' · ' + e.focus + ' · ' + e.mins + ' min'),
        h('button', { class: 'btn small ghost', type: 'button', 'aria-label': 'Delete entry from ' + e.date, text: '✕', onclick: () => { store.data.log = store.data.log.filter((x) => x.id !== e.id); store.save(); renderLog(); } }),
        e.notes ? h('div', { class: 'n', text: e.notes }) : null)));
      if (log.length > shown) list.append(h('button', { class: 'btn small', type: 'button', text: 'Show ' + Math.min(60, log.length - shown) + ' more (' + (log.length - shown) + ' older)', onclick: () => { shown += 60; renderLog(); } }));
      const mins = log.reduce((s, e) => s + e.mins, 0);
      const weekAgo = daysAgoISO(6); // v1.0.1 FIX: local calendar date, 7-day window incl. today (was UTC → off-by-one)
      const wk = log.filter((e) => e.date >= weekAgo).reduce((s, e) => s + e.mins, 0);
      totals.textContent = '';
      [[log.length, 'Sessions'], [Math.round(mins / 60 * 10) / 10, 'Hours'], [wk, 'Min · 7 days'], [new Set(log.map((e) => e.focus)).size, 'Focus areas']]
        .forEach(([v, l]) => totals.append(h('div', { class: 'stat' }, h('b', { text: String(v) }), h('span', { text: l }))));
    }
    const addBtn = h('button', { class: 'btn primary', type: 'button', text: 'Add session', onclick: () => {
      const e = sanitizeLogEntry({ date: fDate.value, mins: fMins.value, focus: fFocus.value, notes: fNotes.value });
      if (!e || e.mins < 1) { toast('Enter a valid date and minutes (1–600)'); return; }
      if (e.date > todayISO()) { toast('That date is in the future'); return; } // v1.0.4 FIX: the input's max goes stale if the page stays open past midnight
      addLog(e); fNotes.value = ''; renderLog(); toast('Session logged');
    } });
    const fileIn = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
    fileIn.addEventListener('change', () => {
      const f = fileIn.files && fileIn.files[0]; fileIn.value = '';
      if (!f) return;
      if (f.size > 512 * 1024) { toast('File too large (max 512 KB)'); return; }
      const rd = new FileReader();
      rd.onload = () => {
        try {
          const parsed = JSON.parse(String(rd.result));
          if (!parsed || parsed.app !== 'golfcoach') throw new Error('not a Golf Coach backup');
          // v1.0.1 FIX: missing/invalid data block used to sanitize to defaults and wipe everything
          if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) throw new Error('backup has no data section');
          if (!window.confirm('Replace your current progress with this backup?')) return;
          store.replace(parsed.data).then((ok) => { showTab('plan'); toast(ok ? 'Backup restored' : 'Backup loaded, but could not be saved on this device'); }); // v1.0.4 FIX: don't claim success when the write failed
        } catch (err) { toast('Could not import: ' + (err && err.message ? err.message : 'invalid file')); }
      };
      rd.onerror = () => toast('Could not read file');
      rd.readAsText(f);
    });
    const exportBtn = h('button', { class: 'btn', type: 'button', text: 'Export backup', onclick: () => {
      const blob = new Blob([JSON.stringify({ app: 'golfcoach', version: APP_VERSION, exported: new Date().toISOString(), data: store.data }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: 'golfcoach_backup_v' + APP_VERSION + '_' + todayISO() + '.json' });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } });
    const resetBtn = h('button', { class: 'btn ghost', type: 'button', text: 'Reset plan checkboxes', onclick: () => { if (window.confirm('Clear all plan checkboxes?')) { store.data.plan = {}; store.save(); showTab('plan'); } } });
    panel.append(h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: '4-week beginner plan' }), h('h2', { text: 'From first grip to first round' }),
      h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Plan progress' }, bar), pct, h('div', { style: 'height:8px' }), h('div', { class: 'list' }, weeks), h('div', { class: 'row end', style: 'margin-top:8px' }, resetBtn)),
      h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'Practice log' }), h('h2', { text: 'Track every session' }), totals, h('div', { style: 'height:10px' }),
        h('div', { class: 'form' }, h('label', null, 'Date', fDate), h('label', null, 'Minutes', fMins), h('label', { class: 'full' }, 'Focus', fFocus), h('label', { class: 'full' }, 'Notes', fNotes)),
        h('div', { class: 'row between', style: 'margin-top:8px' }, h('div', { class: 'row' }, exportBtn, h('button', { class: 'btn', type: 'button', text: 'Import backup', onclick: () => fileIn.click() }), fileIn), addBtn),
        h('div', { style: 'height:6px' }), list));
    prog(); renderLog();
  }

  // ---------------------------------------------------------------- 07 Challenge
  function panelChallenge() {
    let mode = 'phase', diff = 'Rookie', score = 0, streak = 0, round = null, cd = 0, cdTimer = 0, quiz = null;
    const best = store.data.best;
    const stats = h('div', { class: 'stats' });
    function medal(n) { return n >= 20 ? '🥇 Gold' : n >= 10 ? '🥈 Silver' : n >= 5 ? '🥉 Bronze' : '—'; }
    function renderStats() {
      stats.textContent = '';
      [[score, 'Score'], [streak, 'Streak'], [mode === 'phase' ? best.streak : best.quiz + '/' + QUIZ_ROUND, 'Best'], [medal(best.streak), 'Medal']]
        .forEach(([v, l]) => stats.append(h('div', { class: 'stat' }, h('b', { text: String(v) }), h('span', { text: l }))));
    }
    const area = h('div');
    const modeChips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Challenge type' },
      [['phase', 'Phase ID'], ['quiz', 'Setup quiz']].map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(v === mode), text: t, onclick: (e) => { mode = v; $$('button', modeChips).forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); reset(); } })));
    const diffChips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Difficulty' },
      ['Rookie', 'Club', 'Pro'].map((v) => h('button', { type: 'button', 'aria-pressed': String(v === diff), text: v, onclick: (e) => { diff = v; $$('button', diffChips).forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); reset(); } })));
    function stopCd() { clearInterval(cdTimer); cdTimer = 0; }
    cleanups.push(stopCd);
    // v1.0.5 FIX: the Pro clock kept counting down while the tab was hidden (phone locked → round lost). Pause and resume it.
    let cdCtx = null;
    function runCd() {
      stopCd();
      cdTimer = setInterval(() => {
        cd--; cdCtx.timerEl.textContent = Math.max(0, cd) + ' s';
        if (cd <= 0) { stopCd(); answer(-1, null, cdCtx.answers, cdCtx.fb); }
      }, 1000);
    }
    const onVis = () => {
      if (!cdCtx || !round || round.answered || cd <= 0) return;
      if (document.hidden) stopCd(); else runCd();
    };
    document.addEventListener('visibilitychange', onVis);
    cleanups.push(() => document.removeEventListener('visibilitychange', onVis));
    function reset() {
      stopCd(); score = 0; streak = 0; round = null; quiz = null; area.textContent = '';
      S.mode = 'normal'; S.seg = -1; diffChips.hidden = mode !== 'phase';
      area.append(h('p', { class: 'small', text: mode === 'phase'
        ? 'The stage freezes on a swing position — name it. Rookie: 4 key positions. Club: all ten. Pro: random camera and a 6-second clock.'
        : 'Ten questions on stance, ball position, posture and tempo. Answer from the Setup tab specs.' }),
      h('button', { class: 'btn primary', type: 'button', text: mode === 'phase' ? '▶ Start Phase ID' : '▶ Start quiz', onclick: () => (mode === 'phase' ? nextPhaseRound() : startQuiz()) }));
      renderStats(); kick();
    }
    function nextPhaseRound() {
      stopCd();
      if (round && !round.answered) { streak = 0; renderStats(); } // v1.0.1 FIX: a skipped round breaks the streak
      if (engine.club.kind !== 'full' || engine.swingId !== 'full') setClubSwing(engine.club.kind === 'full' ? engine.clubId : 'iron7', 'full');
      if (tempo.running) tempo.stop();
      const keys = engine.keys;
      const pool = diff === 'Rookie' ? [0, 3, 6, 9] : keys.map((_, i) => i);
      let idx; do { idx = pool[Math.floor(Math.random() * pool.length)]; } while (round && idx === round.idx && pool.length > 1);
      const wrong = shuffle(pool.filter((i) => i !== idx)).slice(0, 3);
      const opts = shuffle([idx].concat(wrong));
      round = { idx, answered: false };
      S.mode = 'quiz'; setPlaying(false);
      if (diff === 'Pro') { S.camName = ''; S.camGoal = { yaw: Math.random() * 360, pitch: 4 + Math.random() * 30 }; } else setCam(Math.random() < 0.5 ? 'face' : 'dtl');
      seek(engine.keyTime(idx)); S.seg = -1;
      const fb = h('div', { class: 'feedback', 'aria-live': 'polite' });
      const answers = h('div', { class: 'answers' });
      const timerEl = h('span', { class: 'badge c' });
      opts.forEach((i) => answers.append(h('button', { type: 'button', text: keys[i].id + ' · ' + keys[i].name, onclick: (e) => answer(i, e.currentTarget, answers, fb) })));
      area.textContent = '';
      area.append(h('div', { class: 'row between' }, h('b', { text: 'Which position is on the stage?' }), diff === 'Pro' ? timerEl : null), answers, fb,
        h('div', { class: 'row end', style: 'margin-top:8px' }, h('button', { class: 'btn', type: 'button', text: 'Next →', onclick: nextPhaseRound }), h('button', { class: 'btn ghost', type: 'button', text: 'End game', onclick: reset })));
      if (diff === 'Pro') {
        cd = 6; timerEl.textContent = cd + ' s';
        cdCtx = { timerEl, answers, fb }; runCd();
      }
      if (isNarrow()) $('.stage-col').scrollIntoView({ behavior: S.reduce ? 'auto' : 'smooth', block: 'start' });
    }
    function answer(i, btn, answers, fb) {
      if (!round || round.answered) return;
      round.answered = true; stopCd();
      const k = engine.keys[round.idx];
      const ok = i === round.idx;
      $$('button', answers).forEach((b) => { if (b.textContent.startsWith(k.id + ' ·')) b.classList.add('ok'); });
      if (btn && !ok) btn.classList.add('no');
      if (ok) { score++; streak++; if (streak > best.streak) { best.streak = streak; store.save(); } }
      else streak = 0;
      fb.className = 'feedback ' + (ok ? 'ok' : 'no');
      fb.textContent = (ok ? 'Correct! ' : i === -1 ? 'Time! ' : 'Not quite. ') + k.id + ' — ' + ((D.PHASES[k.id] || {}).cue || k.name);
      S.mode = 'normal'; S.seg = -1; kick();
      renderStats();
      if (ok && !S.reduce) setTimeout(() => { if (round && round.answered && currentTab === 'challenge' && mode === 'phase' && area.contains(fb)) nextPhaseRound(); }, 1400);
    }
    function startQuiz() {
      S.mode = 'normal';
      quiz = { qs: shuffle(D.QUIZ.slice()).slice(0, QUIZ_ROUND), i: 0, right: 0 };
      score = 0; streak = 0; askQuiz();
    }
    function askQuiz() {
      area.textContent = '';
      if (quiz.i >= quiz.qs.length) {
        if (quiz.right > best.quiz) { best.quiz = quiz.right; store.save(); }
        area.append(h('h3', { text: 'You scored ' + quiz.right + ' / ' + quiz.qs.length }),
          h('p', { class: 'small', text: quiz.right >= 9 ? 'Excellent — you know your setup.' : quiz.right >= 6 ? 'Solid. Review the Setup tab for the ones you missed.' : 'Keep studying the Setup tab specs and try again.' }),
          h('button', { class: 'btn primary', type: 'button', text: 'Play again', onclick: startQuiz }));
        renderStats(); return;
      }
      const q = quiz.qs[quiz.i];
      const order = shuffle(q.a.map((_, j) => j));
      const fb = h('div', { class: 'feedback', 'aria-live': 'polite' });
      const answers = h('div', { class: 'answers' });
      let done = false;
      order.forEach((j) => answers.append(h('button', { type: 'button', text: q.a[j], onclick: (e) => {
        if (done) return; done = true;
        const ok = j === q.c;
        e.currentTarget.classList.add(ok ? 'ok' : 'no');
        if (!ok) $$('button', answers).forEach((b) => { if (b.textContent === q.a[q.c]) b.classList.add('ok'); });
        if (ok) { quiz.right++; score++; streak++; } else streak = 0;
        fb.className = 'feedback ' + (ok ? 'ok' : 'no'); fb.textContent = ok ? 'Correct!' : 'Answer: ' + q.a[q.c];
        renderStats();
      } })));
      area.append(h('div', { class: 'small muted', text: 'Question ' + (quiz.i + 1) + ' of ' + quiz.qs.length }), h('b', { text: q.q }), answers, fb,
        h('div', { class: 'row end', style: 'margin-top:8px' }, h('button', { class: 'btn', type: 'button', text: 'Next →', onclick: () => { quiz.i++; askQuiz(); } })));
    }
    panel.append(h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'Challenge' }), h('h2', { text: 'Test your eye and your knowledge' }), stats,
      h('div', { style: 'height:10px' }), modeChips, h('div', { style: 'height:6px' }), diffChips, h('div', { style: 'height:10px' }), area));
    cleanups.push(() => { S.mode = 'normal'; });
    reset();
  }

  // ================================================================ boot
  const ro = new ResizeObserver(() => { pushSize(); kick(); }); // v1.0.2: page measures, renderer (worker or main) just receives the size
  ro.observe($('.stage-wrap'));
  pushSize();
  S.ghostPose = engine.poseAt(0);
  if (window.matchMedia('(max-width: 640px)').matches) $('#settings').open = false; // phones: coach panel closer to the stage
  buildTimeline();
  syncSettingsUI();
  S.cam = Object.assign({ zoom: 1 }, CAMS.face);
  if (S.lefty) S.cam.yaw = 0;
  const startTab = (location.hash || '').replace('#', '');
  showTab(hasOwn(TABS, startTab) ? startTab : 'learn');
  statusEl.textContent = 'READY'; statusEl.classList.add('ready');
  if (!S.reduce && startTab !== 'setup' && startTab !== 'challenge') setPlaying(true); else kick();

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('golfcoach_sw_v1.0.5.js').catch(() => { /* offline cache is optional */ });
  }
  window.GolfCoachDebug = Object.freeze({ get renderer() { return renderer.kind; }, get storage() { return store.backend; }, get wakeLock() { return wake.active; } });
  } // end startApp

  boot();
})();
