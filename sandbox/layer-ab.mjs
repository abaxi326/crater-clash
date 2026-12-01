#!/usr/bin/env node
// Render QA (render-6): interleaved A/B of the flow-line static layer resolution cap on the real GPU.
//   node sandbox/layer-ab.mjs [--dpr 2] [--a 1.5] [--b 2] [--pairs 8]
import { chromium } from 'playwright';
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const dpr = Number(opt('dpr', '2')), A = Number(opt('a', '1.5')), B = Number(opt('b', '2')), pairs = Number(opt('pairs', '8'));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: dpr });
page.on('pageerror', e => console.log('PAGEERROR', e.message));
await page.goto(`http://127.0.0.1:5180/?play=duel&mode=gravity&biome=galaxy&seed=7&quality=high&mute=1`);
await page.waitForFunction(() => window.__cc?.game?.state?.phase === 'aiming', null, { timeout: 30000 });
await page.waitForTimeout(2500);
const r = await page.evaluate(async ([pairs, A, B]) => {
  const fl = window.__cc.renderer.flowLines;
  const fps = async (ms) => { let n = 0; const t0 = performance.now(); await new Promise(res => { const f = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); }); return n / ((performance.now() - t0) / 1000); };
  const set = async (v) => { fl.layerResCap = v; fl.layerBuilt = null; await new Promise(r => setTimeout(r, 700)); return [fl.layer?.width, fl.layer?.height]; };
  const out = []; let sizes = [];
  for (let i = 0; i < pairs; i++) {
    const sa = await set(A); const a = await fps(1000);
    const sb = await set(B); const b = await fps(1000);
    sizes = [sa, sb];
    out.push([+a.toFixed(1), +b.toFixed(1)]);
  }
  fl.layerResCap = null;
  const med = xs => { const s = [...xs].sort((p, q) => p - q); return s[s.length >> 1]; };
  return { pairs: out, medA: med(out.map(p => p[0])), medB: med(out.map(p => p[1])), bWins: out.filter(p => p[1] > p[0]).length, sizes };
}, [pairs, A, B]);
console.log(JSON.stringify(r));
await browser.close();
