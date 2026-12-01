#!/usr/bin/env node
// Render QA (render-7): frame times around a flow-line quality change (high -> medium -> low -> high).
//   node sandbox/tier-switch.mjs [--dpr 1] [--seed 7]
import { chromium } from 'playwright';
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const dpr = Number(opt('dpr', '1')), seed = opt('seed', '7');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: dpr });
page.on('pageerror', e => console.log('PAGEERROR', e.message));
await page.goto(`http://127.0.0.1:5180/?play=duel&mode=gravity&biome=galaxy&seed=${seed}&quality=high&mute=1`);
await page.waitForFunction(() => window.__cc?.game?.state?.phase === 'aiming', null, { timeout: 30000 });
await page.waitForTimeout(2000);
const r = await page.evaluate(async () => {
  const fl = window.__cc.renderer.flowLines;
  const out = {};
  for (const q of ['medium', 'low', 'high']) {
    const before = fl.lineCount;
    const t0 = performance.now();
    const core = window.__cc.renderer; core.effective = q; core.qualityChanged();
    const callMs = performance.now() - t0;
    const dts = []; let last = performance.now(), swappedAt = -1;
    await new Promise(res => { const f = () => { const n = performance.now(); dts.push(n - last); last = n;
      if (swappedAt < 0 && fl.lineCount !== before && !fl.next) swappedAt = dts.length;
      if (dts.length < 90) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    const s = [...dts].sort((a, b) => a - b);
    out[q] = { callMs: +callMs.toFixed(2), lines: [before, fl.lineCount], swapFrame: swappedAt, maxDt: +s[s.length - 1].toFixed(1), p50: +s[s.length >> 1].toFixed(1), buildMs: +fl.buildMs.toFixed(1) };
  }
  return out;
});
console.log(JSON.stringify(r));
await browser.close();
