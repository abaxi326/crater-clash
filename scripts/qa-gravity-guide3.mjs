#!/usr/bin/env node
// QA: aim guide vs real flight during a whole game (state evolves: craters, shields, moved tanks).
// Human (p0) fires random aims with each weapon; the CPU plays normally. Tracks the first projectile object.
// node scripts/qa-gravity-guide2.mjs [--seed 11] [--biome nebula]
import { chromium } from 'playwright';
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const seed = Number(opt('seed', 11)), biome = opt('biome', 'nebula');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', e => console.log('PAGEERROR', e.message));
await page.goto(`http://127.0.0.1:5180/?play=cpu&mode=gravity&biome=${biome}&seed=${seed}&mute=1&difficulty=normal`);
await page.waitForTimeout(2000);
const res = await page.evaluate(async () => {
  const cc = window.__cc, g = cc.game;
  cc.setTimeScale(0);
  const out = [];
  let r = 12345;
  const rnd = () => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let guard = 0; guard < 4000 && g.state.phase !== 'matchOver'; guard++) {
    if (!(g.state.phase === 'aiming' && g.canControl() && g.state.phaseTime > 0.3)) { cc.skip(1 / 30); continue; }
    const me = g.state.tanks[0];
    const w = Object.keys(me.ammo).find(k => me.ammo[k] > 0);
    let a = 15 + rnd() * 150, p = 35 + rnd() * 65; me.weapon = w; found: for (let aa = 10; aa <= 170; aa += 2) for (let pp = 30; pp <= 100; pp += 3) { me.angle = aa; me.power = pp; const q = g.aimGuide(1e6); const e = q[q.length - 1]; if (e && g.state.bodies.some(b => Math.abs(Math.hypot(e.x - b.x, e.y - b.y) - b.radius) < 2.5)) { a = aa; p = pp; break found; } }
    me.weapon = w; me.angle = a; me.power = p;
    const pts = g.aimGuide(1e6).map(v => ({ x: v.x, y: v.y }));
    const gEnd = pts[pts.length - 1];
    const gb = gEnd && g.state.bodies.find(b => Math.abs(Math.hypot(gEnd.x - b.x, gEnd.y - b.y) - b.radius) < 3);
    if (!cc.fire(a, p, w)) { out.push({ w, refused: true }); cc.skip(0.1); continue; }
    const pr0 = g.state.projectiles[0];
    let last = pr0 ? { x: pr0.x, y: pr0.y } : null;
    for (let k = 0; k < 60 * 30 && pr0; k++) {
      cc.skip(1 / 60);
      if (!g.state.projectiles.includes(pr0)) break;
      last = { x: pr0.x, y: pr0.y };
    }
    const err = last && gEnd ? Math.hypot(last.x - gEnd.x, last.y - gEnd.y) : null;
    out.push({ w, a: +a.toFixed(1), p: +p.toFixed(1), shield: !!me.shield, guide: gEnd && [Math.round(gEnd.x), Math.round(gEnd.y)], guideBody: gb?.kind ?? null,
      real: last && [Math.round(last.x), Math.round(last.y)], err: err && Math.round(err) });
  }
  return { out, phase: g.state.phase, scores: g.state.tanks.map(t => t.score) };
});
for (const o of res.out) console.log((o.err > 30 ? 'MISMATCH ' : 'ok       ') + JSON.stringify(o));
console.log('end', res.phase, res.scores);
await browser.close();
