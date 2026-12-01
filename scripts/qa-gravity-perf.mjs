#!/usr/bin/env node
// QA: frame times, gravity (4 bodies incl. black hole + ringed giant) vs classic, idle aiming and a heavy-weapon barrage.
// Also the first frames after start() (body sprite build). node scripts/qa-gravity-perf.mjs [--size 1600x900]
import { chromium } from 'playwright';
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const [w, h] = opt('size', '1600x900').split('x').map(Number);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--enable-unsafe-swiftshader'] });
async function run(q) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on('pageerror', e => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:5180/?play=duel&mute=1&quality=high&${q}`);
  await page.waitForTimeout(3000);
  const r = await page.evaluate(async (q) => {
    const cc = window.__cc;
    const frames = async (ms) => { const out = []; let last = performance.now(); const end = last + ms;
      await new Promise(res => { const f = () => { const n = performance.now(); out.push(n - last); last = n; if (n < end) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); }); return out; };
    const stat = a => { const s = [...a].sort((x, y) => x - y); return { n: a.length, fps: +(1000 / (a.reduce((p, c) => p + c, 0) / a.length)).toFixed(1), p50: +s[s.length >> 1].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), max: +s[s.length - 1].toFixed(1), over50: a.filter(x => x > 50).length }; };
    // Restart: first frames after start (sprite builds)
    const params = new URLSearchParams(q);
    const t0 = performance.now();
    cc.start({ mode: params.get('mode'), biome: params.get('biome'), seed: Number(params.get('seed')) + 1 });
    const startMs = performance.now() - t0;
    const first = await frames(600);
    await new Promise(r => setTimeout(r, 2500));
    const idle = await frames(4000);
    const heavy = ['thunderhead', 'singularity', 'fireworks', 'starfall', 'magma', 'tesla', 'trident', 'faultline', 'sunbeam'];
    let k = 0;
    const iv = setInterval(() => { const g = cc.game; if (g.state.phase === 'aiming') { const wpn = heavy[k++ % heavy.length]; const p = g.state.activePlayer; const me = g.state.tanks[p]; if (me.ammo[wpn] <= 0) me.ammo[wpn] = 1; cc.fire(p === 0 ? 55 : 125, 62, wpn); } }, 100);
    cc.setTimeScale(2);
    const barrage = await frames(12000);
    clearInterval(iv);
    return { startMs: +startMs.toFixed(1), first: stat(first), firstMax3: first.slice(0, 4).map(x => +x.toFixed(1)), idle: stat(idle), barrage: stat(barrage), bodies: cc.game.state.bodies.length };
  }, q);
  await page.close();
  return r;
}
for (const q of ['mode=gravity&biome=galaxy&seed=11', 'mode=classic&biome=verdant&seed=11', 'mode=gravity&biome=galaxy&seed=11&nopost=1']) {
  console.log(q, JSON.stringify(await run(q)));
}
await browser.close();
