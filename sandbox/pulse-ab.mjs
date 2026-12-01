#!/usr/bin/env node
// Render QA (render-3): interleaved A/B of the flow-line pulse cost on the real GPU.
//   node sandbox/pulse-ab.mjs [--dpr 2] [--seed 7] [--biome galaxy] [--quality high] [--pairs 10]
// A = normal frame, B = FlowLines.drawPulses stubbed out. Prints per-pair fps and the medians.
import { chromium } from 'playwright';
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const dpr = Number(opt('dpr', '2')), seed = opt('seed', '7'), biome = opt('biome', 'galaxy'), quality = opt('quality', 'high');
const pairs = Number(opt('pairs', '10'));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: dpr });
page.on('pageerror', e => console.log('PAGEERROR', e.message));
await page.goto(`http://127.0.0.1:5180/?play=duel&mode=gravity&biome=${biome}&seed=${seed}&quality=${quality}&mute=1`);
await page.waitForFunction(() => window.__cc?.game?.state?.phase === 'aiming', null, { timeout: 30000 });
await page.waitForTimeout(2500);
const r = await page.evaluate(async (pairs) => {
  const fl = window.__cc.renderer.flowLines ?? window.__cc.renderer.core?.flowLines;
  if (!fl) return { error: 'no flowLines' };
  const orig = fl.drawPulses;
  const fps = async (ms) => { let n = 0; const t0 = performance.now(); await new Promise(res => { const f = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); }); return n / ((performance.now() - t0) / 1000); };
  const settle = () => new Promise(r => setTimeout(r, 150));
  const out = [];
  for (let i = 0; i < pairs; i++) {
    fl.drawPulses = orig; await settle(); const a = await fps(1000);
    fl.drawPulses = () => {}; await settle(); const b = await fps(1000);
    out.push([+a.toFixed(1), +b.toFixed(1)]);
  }
  fl.drawPulses = orig;
  const med = xs => { const s = [...xs].sort((p, q) => p - q); return s[s.length >> 1]; };
  return { pairs: out, medA: med(out.map(p => p[0])), medB: med(out.map(p => p[1])), bWins: out.filter(p => p[1] > p[0]).length, lines: fl.lineCount };
}, pairs);
console.log(JSON.stringify(r));
await browser.close();
