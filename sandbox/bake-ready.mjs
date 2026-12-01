#!/usr/bin/env node
// Render QA (render-5): when do body sprites finish baking vs when aiming starts? Real GPU.
//   node sandbox/bake-ready.mjs [--dpr 2] [--seed 8] [--biome galaxy] [--throttle 4] [--shot file.png]
import { chromium } from 'playwright';
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const dpr = Number(opt('dpr', '2')), seed = opt('seed', '8'), biome = opt('biome', 'galaxy'), throttle = Number(opt('throttle', '1'));
const shot = opt('shot', '');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: dpr });
page.on('pageerror', e => console.log('PAGEERROR', e.message));
if (throttle > 1) { const cdp = await page.context().newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle }); }
const t0 = Date.now();
await page.goto(`http://127.0.0.1:5180/?play=duel&mode=gravity&biome=${biome}&seed=${seed}&mute=1`);
let aimingAt = -1, readyAt = -1, notReadyAtAim = null;
while (Date.now() - t0 < 30000 && (aimingAt < 0 || readyAt < 0)) {
  const s = await page.evaluate(() => {
    const cc = window.__cc; const en = cc?.renderer?.bodies?.entries;
    if (!cc?.game?.state || !en) return null;
    return { phase: cc.game.state.phase, pending: en.filter(e => !e.ready).map(e => e.body.kind), n: en.length };
  }).catch(() => null);
  const t = Date.now() - t0;
  if (s && s.n > 0) {
    if (aimingAt < 0 && s.phase === 'aiming') {
      aimingAt = t; notReadyAtAim = s.pending;
      if (shot) await page.screenshot({ path: shot });
    }
    if (readyAt < 0 && s.pending.length === 0) readyAt = t;
  }
  await page.waitForTimeout(50);
}
console.log(JSON.stringify({ dpr, seed, biome, throttle, aimingAt, readyAt, notReadyAtAim }));
await browser.close();
