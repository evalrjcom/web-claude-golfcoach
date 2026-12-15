/*!
 * golfcoach_contentkit_v1.0.2.js — Golf Coach v1.0.2 content loader + validator
 * Coaching content lives in golfcoach_content_v1.0.2.json so coaches can add drills, faults, quiz questions
 * or pro principles without touching code. Everything is validated before use:
 *   - fatal: a required section is missing or the wrong type → the app shows an error instead of half-working
 *   - per-entry: an invalid drill/fault/question is dropped with a warning; the rest still loads
 *   - cross-references (fault → drill ids, phase → pro ids, preset → clubs/swings) are checked
 * UMD: window.GolfContent in the browser, module.exports in Node (used by the CI tests).
 */
(function (root) {
  'use strict';

  const VERSION = '1.0.2';
  const MAX_BYTES = 2 * 1024 * 1024;      // refuse absurd payloads before JSON.parse
  const MAX_STR = 800;                     // longest single text field
  const ID_RE = /^[a-z0-9_-]{1,32}$/;
  const DRILL_CATS = ['Setup', 'Full swing', 'Short game', 'Putting'];
  const LEVELS = ['Rookie', 'Club', 'Pro'];
  const CAMS = ['face', 'dtl', 'three', 'top'];
  const SPEC_KEYS = ['stance', 'ball', 'weight', 'tilt', 'bend', 'knee', 'leanA', 'leanI', 'hands', 'strike', 'thought'];

  const isStr = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= (max || MAX_STR);
  const isStrArr = (a, min) => Array.isArray(a) && a.length >= (min || 1) && a.length <= 40 && a.every((s) => isStr(s));
  const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
  function deepFreeze(o) {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); }
    return o;
  }

  /**
   * Validate raw content. opts.clubs / opts.swings: allowed preset values (from GolfEngine).
   * Returns { ok, content, errors[], warnings[] } — content is a sanitized, deep-frozen copy.
   */
  function validate(raw, opts) {
    const errors = [], warnings = [];
    const clubs = (opts && opts.clubs) || null, swings = (opts && opts.swings) || null;
    if (!isObj(raw)) return { ok: false, content: null, errors: ['content is not a JSON object'], warnings };
    if (raw.schema !== 'golfcoach-content') errors.push('schema must be "golfcoach-content"');
    for (const k of ['PHASES', 'PROS', 'SPECS', 'GRIP']) if (!isObj(raw[k])) errors.push(k + ' must be an object');
    for (const k of ['POSTURE', 'DRILLS', 'FAULTS', 'PLAN', 'QUIZ']) if (!Array.isArray(raw[k])) errors.push(k + ' must be an array');
    if (errors.length) return { ok: false, content: null, errors, warnings };

    // PROS
    const PROS = {};
    for (const [id, p] of Object.entries(raw.PROS)) {
      if (ID_RE.test(id) && isObj(p) && isStr(p.who, 80) && isStr(p.source, 160) && isStr(p.idea) && isStr(p.apply)) PROS[id] = { who: p.who, source: p.source, idea: p.idea, apply: p.apply };
      else warnings.push('PROS.' + id + ' dropped (needs who, source, idea, apply)');
    }
    // PHASES
    const PHASES = {};
    for (const [id, p] of Object.entries(raw.PHASES)) {
      if (!/^[A-Z][0-9]{1,2}$/.test(id) || !isObj(p) || !isStr(p.title, 80) || !isStr(p.cue, 120) || !isStrArr(p.checks)) { warnings.push('PHASES.' + id + ' dropped'); continue; }
      const pro = typeof p.pro === 'string' && PROS[p.pro] ? p.pro : null;
      if (p.pro && !pro) warnings.push('PHASES.' + id + '.pro "' + p.pro + '" not in PROS');
      PHASES[id] = { title: p.title, cue: p.cue, checks: p.checks.slice(), tip: isStr(p.tip) ? p.tip : '', mistake: isStr(p.mistake) ? p.mistake : '', pro };
    }
    // SPECS (one entry per club id)
    const SPECS = {};
    for (const [id, sp] of Object.entries(raw.SPECS)) {
      if (clubs && !clubs.includes(id)) { warnings.push('SPECS.' + id + ' is not a known club'); continue; }
      if (!isObj(sp)) { warnings.push('SPECS.' + id + ' dropped'); continue; }
      const o = {}; for (const k of SPEC_KEYS) o[k] = isStr(sp[k], 200) ? sp[k] : '—';
      SPECS[id] = o;
    }
    if (clubs) for (const c of clubs) if (!SPECS[c]) warnings.push('SPECS missing club "' + c + '"');
    // GRIP / POSTURE
    const g = raw.GRIP;
    const GRIP = {
      steps: isStrArr(g.steps) ? g.steps.slice() : [],
      styles: Array.isArray(g.styles) ? g.styles.filter((s) => isObj(s) && isStr(s.name, 80) && isStr(s.note)).map((s) => ({ name: s.name, note: s.note })) : [],
      faults: Array.isArray(g.faults) ? g.faults.filter((s) => isObj(s) && isStr(s.name, 120) && isStr(s.result)).map((s) => ({ name: s.name, result: s.result })) : []
    };
    const POSTURE = raw.POSTURE.filter((s) => isStr(s));
    // DRILLS
    const ids = new Set();
    const DRILLS = [];
    raw.DRILLS.forEach((d, i) => {
      const why = [];
      if (!isObj(d)) why.push('not an object');
      else {
        if (!ID_RE.test(d.id || '')) why.push('id must match ' + ID_RE);
        else if (ids.has(d.id)) why.push('duplicate id "' + d.id + '"');
        if (!isStr(d.name, 80)) why.push('name');
        if (!DRILL_CATS.includes(d.cat)) why.push('cat must be one of ' + DRILL_CATS.join(', '));
        if (!LEVELS.includes(d.level)) why.push('level must be one of ' + LEVELS.join(', '));
        if (!(Number.isFinite(d.mins) && d.mins > 0 && d.mins <= 240)) why.push('mins 1–240');
        for (const k of ['reps', 'goal', 'setup', 'cue', 'check']) if (!isStr(d[k])) why.push(k);
        if (!isStrArr(d.steps)) why.push('steps');
        const pr = d.preset;
        if (!isObj(pr)) why.push('preset');
        else {
          if (clubs && !clubs.includes(pr.club)) why.push('preset.club');
          if (swings && !swings.includes(pr.swing)) why.push('preset.swing');
          if (!CAMS.includes(pr.cam)) why.push('preset.cam');
          if (pr.phase != null && !(Number.isInteger(pr.phase) && pr.phase >= 0 && pr.phase <= 9)) why.push('preset.phase 0–9');
        }
      }
      if (why.length) { warnings.push('DRILLS[' + i + '] dropped: ' + why.join('; ')); return; }
      ids.add(d.id);
      DRILLS.push(sanitizeEntry(d, ['id', 'name', 'cat', 'level', 'mins', 'reps', 'goal', 'setup', 'steps', 'cue', 'check', 'preset']));
    });
    // FAULTS (drill references must exist)
    const FAULTS = [];
    raw.FAULTS.forEach((f, i) => {
      const ok = isObj(f) && ID_RE.test(f.id || '') && isStr(f.name, 80) && isStr(f.see) && isStrArr(f.causes) && isStrArr(f.fix) && Array.isArray(f.drills) && isObj(f.preset)
        && (!clubs || clubs.includes(f.preset.club)) && (!swings || swings.includes(f.preset.swing)) && CAMS.includes(f.preset.cam);
      if (!ok) { warnings.push('FAULTS[' + i + '] dropped'); return; }
      const drills = f.drills.filter((id) => ids.has(id));
      if (drills.length !== f.drills.length) warnings.push('FAULTS.' + f.id + ': unknown drill ids removed');
      FAULTS.push(Object.assign(sanitizeEntry(f, ['id', 'name', 'see', 'causes', 'fix', 'preset']), { drills }));
    });
    // PLAN (key format w#-s#-t# in storage limits it to 9 weeks × 10 sessions × 10 tasks)
    const PLAN = raw.PLAN.filter((w) => isObj(w) && Number.isInteger(w.week) && w.week >= 1 && w.week <= 9 && isStr(w.theme, 120) && Array.isArray(w.sessions))
      .map((w) => ({ week: w.week, theme: w.theme, sessions: w.sessions.slice(0, 10).filter((s) => isObj(s) && isStr(s.name, 120) && isStrArr(s.tasks)).map((s) => ({ name: s.name, tasks: s.tasks.slice(0, 10) })) }));
    if (PLAN.length !== raw.PLAN.length) warnings.push('PLAN: invalid weeks dropped');
    // QUIZ
    const QUIZ = raw.QUIZ.filter((q) => isObj(q) && isStr(q.q, 240) && Array.isArray(q.a) && q.a.length >= 2 && q.a.length <= 6 && q.a.every((x) => isStr(x, 160))
      && Number.isInteger(q.c) && q.c >= 0 && q.c < q.a.length).map((q) => ({ q: q.q, a: q.a.slice(), c: q.c }));
    if (QUIZ.length !== raw.QUIZ.length) warnings.push('QUIZ: ' + (raw.QUIZ.length - QUIZ.length) + ' invalid question(s) dropped');
    if (QUIZ.length < 4) errors.push('QUIZ needs at least 4 valid questions');
    if (!DRILLS.length) errors.push('DRILLS has no valid entries');

    const content = deepFreeze({ PHASES, PROS, SPECS, GRIP, POSTURE, DRILLS, FAULTS, PLAN, QUIZ });
    return { ok: errors.length === 0, content: errors.length ? null : content, errors, warnings };
  }

  // copy only whitelisted keys (prototype-pollution safe: no __proto__/constructor ever copied)
  function sanitizeEntry(src, keys) {
    const o = {};
    for (const k of keys) { const v = src[k]; o[k] = Array.isArray(v) ? v.slice() : isObj(v) ? Object.assign({}, v) : v; }
    return o;
  }

  /** Browser loader with timeout, size limit and validation. */
  async function load(url, opts) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctl && ctl.abort(), (opts && opts.timeoutMs) || 10000);
    try {
      const res = await fetch(url, { cache: 'no-cache', credentials: 'same-origin', signal: ctl ? ctl.signal : undefined });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      if (text.length > MAX_BYTES) throw new Error('content file too large');
      const v = validate(JSON.parse(text), opts);
      if (v.warnings.length && typeof console !== 'undefined') console.info('[GolfContent] ' + v.warnings.length + ' warning(s):\n' + v.warnings.join('\n'));
      if (!v.ok) throw new Error(v.errors.join('; '));
      return v.content;
    } catch (e) {
      throw new Error(e && e.name === 'AbortError' ? 'content request timed out' : (e && e.message) || String(e));
    } finally { clearTimeout(timer); }
  }

  const api = { VERSION, validate, load, DRILL_CATS, LEVELS, CAMS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GolfContent = api;
})(typeof window !== 'undefined' ? window : typeof self !== 'undefined' ? self : globalThis);
