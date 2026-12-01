#!/usr/bin/env node
// QA: does aimGuide(1e6) end where the real shot ends? Restarts the same seed for every sample.
// node scripts/qa-gravity-guide.mjs [--seed 11] [--biome nebula] [--weapon magma] [--n 40]
import { chromium } from 'playwright';
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const seed = Number(opt('seed', 11)), biome = opt('biome', 'nebula'), weapon = opt('weapon', 'magma'), N = Number(opt('n', 40));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', e => console.log('PAGEERROR', e.message));
await page.goto(`http://127.0.0.1:5180/?play=duel&mode=gravity&biome=${biome}&seed=${seed}&mute=1`);
await page.waitForTimeout(2000);
const res = await page.evaluate(async ([seed, biome, weapon, N]) => {
  const cc = window.__cc;
  cc.setTimeScale(0);
  const out = [];
  const samples = [];
  const angles = opt => opt;
  for (let i = 0; i < N; i++) samples.push([10 + ((i * 37) % 160), 30 + ((i * 53) % 70)]);
  if (window.__extra) samples.push(...window.__extra);
  for (const [a, p] of samples) {
    cc.start({ mode: 'gravity', biome, seed});
    let g = cc.game;
    for (let k = 0; k < 600 && !(g.state.phase === 'aiming' && g.state.phaseTime > 0.2); k++) cc.skip(1 / 60);
    const me = g.state.tanks[g.state.activePlayer];
    me.weapon = weapon; me.angle = a; me.power = p;
    const pts = g.aimGuide(1e6).map(v => ({ x: v.x, y: v.y }));
    const gEnd = pts[pts.length - 1];
    const body = g.state.bodies.find(b => Math.abs(Math.hypot(gEnd.x - b.x, gEnd.y - b.y) - b.radius) < 3);
    const tx0 = me.x, ty0 = me.y;
    cc.fire(a, p, weapon);
    let last = null, n = 0, age = 0;
    for (let k = 0; k < 60 * 30; k++) {
      cc.skip(1 / 60);
      const pr = g.state.projectiles[0];
      if (pr) { last = { x: pr.x, y: pr.y }; n++; }
      else if (n > 0) break;
      if (g.state.phase !== 'flight' && n > 0) break;
    }
    out.push({ a, p, guide: { x: +gEnd.x.toFixed(0), y: +gEnd.y.toFixed(0) }, guideBody: body?.kind ?? null, real: last && { x: +last.x.toFixed(0), y: +last.y.toFixed(0) },
      err: last ? +Math.hypot(last.x - gEnd.x, last.y - gEnd.y).toFixed(0) : null, frames: n, tankMovedBeforeFire: Math.hypot(me.x - tx0, me.y - ty0) });
  }
  return out;
}, [seed, biome, weapon, N]);
let bad = 0;
for (const r of res) { if (r.err === null || r.err > 25) { bad++; console.log('MISMATCH', JSON.stringify(r)); } }
console.log(`${res.length} samples, ${bad} mismatches > 25px`);
console.log('sample ok:', JSON.stringify(res.slice(0, 3)));
await browser.close();
