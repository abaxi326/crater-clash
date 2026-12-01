#!/usr/bin/env node
/**
 * QA (game feel): deterministic frame-stepped capture. requestAnimationFrame is virtualised so the game
 * advances exactly --step ms per frame; a screenshot is taken every --every frames and the frames are
 * tiled into a labelled contact sheet.
 *   node scripts/qa-feel-seq.mjs <url> --name id [--size 1280x720] [--wait 3000] [--setup js]
 *        [--action js] [--frames 90] [--every 6] [--step 16.667] [--cols 5] [--pre js-per-frame]
 * Output: shots/qa-feel/<name>/sNNN.jpg, sheet.jpg, telemetry.json (one row per frame).
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const o = { url: '', name: 'seq', size: '1280x720', wait: 3000, setup: '', action: '', frames: 90, every: 6, step: 1000 / 60, cols: 5, start: 0, scale: 0.5 };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i], n = () => argv[++i];
  if (a === '--name') o.name = n(); else if (a === '--size') o.size = n(); else if (a === '--wait') o.wait = +n();
  else if (a === '--setup') o.setup = n(); else if (a === '--action') o.action = n(); else if (a === '--frames') o.frames = +n();
  else if (a === '--every') o.every = +n(); else if (a === '--step') o.step = +n(); else if (a === '--cols') o.cols = +n();
  else if (a === '--start') o.start = +n(); else if (a === '--clip') o.clip = n().split(',').map(Number); else if (a === '--scale') o.scale = +n(); else if (!o.url) o.url = a;
}
const url = /^https?:/.test(o.url) ? o.url : 'http://127.0.0.1:5180' + (o.url.startsWith('/') ? '' : '/') + o.url;
const [vw, vh] = o.size.split('x').map(Number);
const dir = `shots/qa-feel/${o.name}`;
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
try {
  const page = await browser.newPage({ viewport: { width: vw, height: vh } });
  page.on('pageerror', e => console.log('[pageerror]', e.message));
  page.on('console', m => { if (m.type() === 'error') console.log('[console.error]', m.text()); });
  await page.addInitScript(() => {
    const real = window.requestAnimationFrame.bind(window);
    const vt = window.__vt = { manual: false, q: [], now: 0 };
    window.requestAnimationFrame = cb => { if (!vt.manual) return real(cb); vt.q.push(cb); return 1e6 + vt.q.length; };
    vt.go = () => { vt.manual = true; vt.now = performance.now(); };
    vt.step = ms => { vt.now += ms; const cbs = vt.q; vt.q = []; for (const cb of cbs) cb(vt.now); };
  });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(o.wait);
  if (o.setup) console.log('[setup]', JSON.stringify(await page.evaluate(o.setup)));
  await page.evaluate(() => window.__vt.go());
  await page.waitForTimeout(100); // let the real rAF chain hand over to the virtual queue
  const sample = () => {
    const cc = window.__cc, r = cc.renderer, cam = r.camera, st = cc.game.state;
    return {
      ts: +cc.time.scale.toFixed(3), z: +cam.scale.toFixed(4), cx: +cam.cx.toFixed(1), cy: +cam.cy.toFixed(1),
      roll: +cam.roll.toFixed(4), sh: +cam.shakeAmount.toFixed(3), fl: +r.flashAmount.toFixed(3), ch: +r.chromaAmount.toFixed(3),
      ph: st.phase, ap: st.activePlayer, turn: st.turn, sc: st.tanks.map(t => t.score),
      hud: [...document.querySelectorAll('.cc-score__num')].map(e => e.textContent), np: st.projectiles.length,
    };
  };
  if (o.action) console.log('[action]', JSON.stringify(await page.evaluate(o.action)));
  const rows = [], shots = [];
  for (let f = 0; f < o.frames; f++) {
    const row = await page.evaluate(([ms, fn]) => { window.__vt.step(ms); return (0, eval)(fn)(); }, [o.step, `(${sample})`]);
    row.f = f; row.ms = Math.round((f + 1) * o.step);
    rows.push(row);
    if (f >= o.start && (f - o.start) % o.every === 0) {
      const file = `${dir}/s${String(f).padStart(3, '0')}.jpg`;
      await page.screenshot({ path: file, type: 'jpeg', quality: 80, ...(o.clip ? { clip: { x: o.clip[0], y: o.clip[1], width: o.clip[2], height: o.clip[3] } } : {}) });
      shots.push({ file, label: `f${f} ${row.ms}ms ts${row.ts} ${row.ph}` });
    }
  }
  writeFileSync(`${dir}/telemetry.json`, JSON.stringify(rows));
  // Contact sheet.
  const tw = Math.round((o.clip ? o.clip[2] : vw) * o.scale), th = Math.round((o.clip ? o.clip[3] : vh) * o.scale), cols = o.cols, rowsN = Math.ceil(shots.length / cols);
  const sheet = await browser.newPage({ viewport: { width: tw * cols, height: (th + 18) * rowsN } });
  const imgs = shots.map(s => `<div style="position:relative;width:${tw}px;height:${th + 18}px;float:left"><img src="data:image/jpeg;base64,${readFileSync(s.file).toString('base64')}" style="width:${tw}px;height:${th}px;display:block"><div style="font:12px monospace;color:#fff;background:#000;height:18px">${s.label}</div></div>`).join('');
  await sheet.setContent(`<body style="margin:0;background:#000">${imgs}</body>`);
  await sheet.screenshot({ path: `${dir}/sheet.jpg`, type: 'jpeg', quality: 85, fullPage: true });
  console.log(`[done] ${shots.length} shots -> ${resolve(dir)}/sheet.jpg`);
} finally {
  await browser.close();
}
