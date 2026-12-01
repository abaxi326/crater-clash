#!/usr/bin/env node
/**
 * QA (game feel): dense capture of a scripted moment.
 *   node scripts/qa-feel-cap.mjs <url> --name <id> [--size WxH] [--wait ms] [--setup js] [--action js]
 *        [--dur ms] [--every ms] [--shots 1]
 * Records per-rAF telemetry (frame dt, camera, time scale, flash/chroma, HUD score text) for --dur ms
 * after running --action, and (with --shots) CDP screencast frames saved every >= --every ms to
 * shots/qa-feel/<name>/f<ms>.jpg. Telemetry -> shots/qa-feel/<name>/telemetry.json, summary printed.
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const o = { url: '', name: 'cap', size: '1600x900', wait: 2500, setup: '', action: '', dur: 3000, every: 90, shots: false };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i], n = () => argv[++i];
  if (a === '--name') o.name = n(); else if (a === '--size') o.size = n(); else if (a === '--wait') o.wait = +n();
  else if (a === '--setup') o.setup = n(); else if (a === '--action') o.action = n(); else if (a === '--dur') o.dur = +n();
  else if (a === '--every') o.every = +n(); else if (a === '--shots') o.shots = n() === '1'; else if (!o.url) o.url = a;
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
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(o.wait);
  if (o.setup) console.log('[setup]', JSON.stringify(await page.evaluate(o.setup)));
  await page.evaluate(() => {
    const cc = window.__cc, r = cc.renderer, cam = r.camera ?? r.core?.camera;
    const rec = window.__feel = { t0: performance.now(), rows: [], on: true };
    let last = performance.now();
    const q = s => document.querySelector(s);
    const tick = now => {
      if (!rec.on) return;
      const st = cc.game.state;
      const cards = [...document.querySelectorAll('.cc-score__num')].map(e => e.textContent);
      rec.rows.push({
        t: +(now - rec.t0).toFixed(1), dt: +(now - last).toFixed(1), ts: +cc.time.scale.toFixed(3),
        z: cam ? +cam.scale.toFixed(4) : null, cx: cam ? +cam.cx.toFixed(1) : null, cy: cam ? +cam.cy.toFixed(1) : null,
        roll: cam ? +cam.roll.toFixed(4) : null, sh: cam ? +cam.shakeAmount.toFixed(3) : null,
        fl: +(r.flashAmount ?? r.core?.flashAmount ?? 0).toFixed(3), ch: +(r.chromaAmount ?? r.core?.chromaAmount ?? 0).toFixed(3),
        ph: st.phase, ap: st.activePlayer, sc: st.tanks.map(t => t.score), hud: cards,
        np: st.projectiles.length, banner: q('.cc-banner, .cc-turn-banner')?.textContent?.slice(0, 40) ?? '',
      });
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  let cdp = null, frames = 0, lastSaved = -1e9;
  const tStart = Date.now();
  if (o.shots) {
    cdp = await page.context().newCDPSession(page);
    cdp.on('Page.screencastFrame', async f => {
      const ms = Date.now() - tStart;
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
      if (ms - lastSaved < o.every) return;
      lastSaved = ms; frames++;
      writeFileSync(`${dir}/f${String(ms).padStart(5, '0')}.jpg`, Buffer.from(f.data, 'base64'));
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: vw, maxHeight: vh, everyNthFrame: 1 });
  }
  if (o.action) console.log('[action]', JSON.stringify(await page.evaluate(o.action)));
  await page.waitForTimeout(o.dur);
  if (cdp) await cdp.send('Page.stopScreencast').catch(() => {});
  const rows = await page.evaluate(() => { window.__feel.on = false; return window.__feel.rows; });
  writeFileSync(`${dir}/telemetry.json`, JSON.stringify(rows));
  const dts = rows.map(r => r.dt).slice(1);
  const sorted = [...dts].sort((a, b) => a - b);
  const pct = p => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  console.log(`[frames] rows=${rows.length} shots=${frames} dt p50=${pct(0.5)} p95=${pct(0.95)} max=${sorted.at(-1)} (>50ms: ${dts.filter(d => d > 50).length})`);
} finally {
  await browser.close();
}
