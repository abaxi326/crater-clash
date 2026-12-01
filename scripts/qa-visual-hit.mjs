// node scripts/qa-visual-hit.mjs <biome> <seed> <weapon> <WxH> : direct hit, frames after impact (real time)
import { chromium } from 'playwright';
const [biome = 'verdant', seed = '7', weapon = 'ember', size = '1920x1080'] = process.argv.slice(2);
const [vw, vh] = size.split('x').map(Number);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: vw, height: vh } });
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.goto(`http://127.0.0.1:5180/?play=cpu&biome=${biome}&seed=${seed}&mute=1`);
await page.waitForTimeout(1500);
const info = await page.evaluate(w => {
  const cc = window.__cc;
  for (let s = 0; s < 20 && cc.game.state.phase !== 'aiming'; s += 0.1) cc.skip(0.1);
  const g = cc.game.state, t = g.tanks[g.activePlayer], e = g.tanks[1 - g.activePlayer]; let b = null;
  t.weapon = w;
  for (let a = 25; a <= 80; a += 1) for (let p = 30; p <= 100; p += 0.5) { t.angle = e.x > t.x ? a : 180 - a; t.power = p; const P = cc.game.aimGuide(6000), l = P[P.length - 1]; if (!l) continue; const d = Math.hypot(l.x - e.x, l.y - (e.y - 10)); if (!b || d < b.d) b = { d, a: t.angle, p }; }
  cc.fire(b.a, b.p, w);
  for (let i = 0; i < 900; i++) { if (g.projectiles.length === 0 && g.phase !== 'flight') break; if (g.projectiles.length === 0) break; cc.skip(1 / 60); }
  return { b, score: g.tanks.map(t => t.score), dmg: g.tanks.map(t => t.damageTaken), phase: g.phase };
}, weapon);
console.log(JSON.stringify(info));
for (const ms of [0, 120, 250, 450, 800]) { await page.waitForTimeout(ms ? ms - (ms > 120 ? 0 : 0) : 0); await page.screenshot({ path: `shots/qa-visual/hit-${biome}-${weapon}-${size}-${ms}.png` }); }
console.log(JSON.stringify(await page.evaluate(() => window.__cc.game.state.tanks.map(t => t.score))));
await browser.close();
