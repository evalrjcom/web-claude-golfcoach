#!/usr/bin/env node
/*!
 * golfcoach_browser_v1.0.5.js — Golf Coach v1.0.5 headless-browser regression checks (needs `playwright`)
 * Run: npm i playwright && npx playwright install chromium && node tests/golfcoach_browser_v1.0.5.js
 * Env: CHROME_PATH=/usr/bin/google-chrome to use an installed Chrome instead of the Playwright download.
 * Covers the bugs fixed in v1.0.1–v1.0.5 that only show in a real page: hash/tab hardening, tampered saved settings,
 * drill-log minutes, future-date guard, import validation, tempo start/stop, log paging, quiz-clock pause, no page errors.
 */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
let fails = 0, passes = 0;
const check = (n, c, d) => { if (c) passes++; else { fails++; console.error('✗ ' + n + (d !== undefined ? ' — ' + d : '')); } };

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]); const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
  const open = async (hash, setup) => {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const pg = await ctx.newPage(); const errs = [];
    pg.on('pageerror', (e) => errs.push(String(e)));
    pg.on('response', (r) => { if (r.status() === 404) errs.push('404 ' + r.url()); });
    await pg.goto(base); if (setup) { await pg.evaluate(setup); }
    await pg.goto(base + (hash || '')); if (setup) await pg.reload(); await pg.waitForTimeout(700);
    return { pg, ctx, errs };
  };
  const tab = (pg) => pg.evaluate("document.querySelector('.tabs [aria-selected=true]').dataset.tab");

  // hash hardening
  for (const h of ['#__proto__', '#constructor', '#toString']) {
    const { pg, ctx, errs } = await open(h);
    check('hash ' + h + ' → learn tab', (await tab(pg)) === 'learn');
    check('hash ' + h + ' → no page errors / 404s', errs.length === 0, errs.join('|'));
    await ctx.close();
  }
  { const { pg, ctx } = await open('#drills'); check('hash #drills opens drills', (await tab(pg)) === 'drills'); await ctx.close(); }

  // tampered saved settings
  { const { pg, ctx, errs } = await open('', "localStorage.setItem('golfcoach.v1', JSON.stringify({settings:{club:'constructor',swing:'__proto__'},log:[]}))");
    const vals = await pg.evaluate("[...document.querySelectorAll('select')].map(s=>s.value)");
    check('tampered club/swing fall back to defaults', vals.includes('iron7') && vals.includes('full'), vals.join(','));
    check('tampered settings: no page errors', errs.length === 0, errs.join('|')); await ctx.close(); }

  // drill log minutes, future date, paging, import
  { const seed = "localStorage.setItem('golfcoach.v1', JSON.stringify({log:" + JSON.stringify(Array.from({ length: 75 }, (_, i) => ({ id: 'x' + i, date: '2025-01-' + String(1 + (i % 28)).padStart(2, '0'), mins: 10, focus: 'Drill', notes: '' }))) + "}))";
    const { pg, ctx, errs } = await open('#plan', seed);
    check('log paging: 60 shown first', (await pg.locator('.log-entry').count()) === 60);
    await pg.click('text=/Show \\d+ more/'); check('log paging: all 75 after "Show more"', (await pg.locator('.log-entry').count()) === 75);
    await pg.fill('input[type=date]', '2099-01-01'); await pg.click('text=Add session');
    check('future date rejected', /future/.test(await pg.evaluate("document.querySelector('.toast').textContent")));
    await pg.evaluate("location.hash='#drills'"); await pg.waitForTimeout(300);
    await pg.locator('#panel .list > *').first().click(); await pg.click('text=Save to practice log');
    await pg.evaluate("location.hash='#plan'"); await pg.waitForTimeout(400);
    const first = await pg.evaluate("document.querySelector('.log-entry').innerText");
    check('drill saved without timer logs suggested minutes (not 1)', / (?!1 min)\d+ min/.test(first) && !/ 1 min/.test(first), first.replace(/\n/g, ' '));
    const fi = await pg.evaluate("(()=>{const i=document.querySelector('input[type=file]');return !!i})()");
    check('import control present', fi);
    await pg.setInputFiles('input[type=file]', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"golfcoach"}') });
    await pg.waitForTimeout(300);
    check('import without data section rejected', /no data section/.test(await pg.evaluate("document.querySelector('.toast').textContent")));
    check('log page: no page errors', errs.length === 0, errs.join('|')); await ctx.close(); }

  // tempo: count-in start, running state, clean stop
  { const { pg, ctx, errs } = await open('#tempo');
    await pg.locator('#panel .btn.primary').first().click(); await pg.waitForTimeout(400);
    check('tempo running (beat dots shown)', await pg.evaluate("!document.querySelector('#tempoBeat').hidden"));
    await pg.click('text=/Stop/'); await pg.waitForTimeout(300);
    check('tempo stopped (beat dots hidden)', await pg.evaluate("document.querySelector('#tempoBeat').hidden"));
    check('tempo: no page errors', errs.length === 0, errs.join('|')); await ctx.close(); }

  // Pro quiz clock pauses while hidden
  { const { pg, ctx, errs } = await open('#challenge');
    await pg.click('button:has-text("Pro")'); await pg.click('text=Start Phase ID'); await pg.waitForTimeout(1200);
    const t0 = await pg.evaluate("document.querySelector('.badge.c').textContent");
    await pg.evaluate("Object.defineProperty(document,'hidden',{configurable:true,get:()=>true}); document.dispatchEvent(new Event('visibilitychange'))");
    await pg.waitForTimeout(2500);
    const t1 = await pg.evaluate("document.querySelector('.badge.c').textContent");
    check('Pro clock frozen while hidden', t0 === t1, t0 + ' → ' + t1);
    await pg.evaluate("Object.defineProperty(document,'hidden',{configurable:true,get:()=>false}); document.dispatchEvent(new Event('visibilitychange'))");
    await pg.waitForTimeout(1300);
    const t2 = await pg.evaluate("document.querySelector('.badge.c').textContent");
    check('Pro clock resumes when visible', t2 !== t1 || /^0/.test(t2), t1 + ' → ' + t2);
    check('quiz: no page errors', errs.length === 0, errs.join('|')); await ctx.close(); }

  await browser.close(); server.close();
  console.log((fails ? '✗ ' : '✓ ') + passes + ' browser checks passed, ' + fails + ' failed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
