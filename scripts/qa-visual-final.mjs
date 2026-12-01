// node scripts/qa-visual-final.mjs <biome> <weapon> <WxH>: rigs the last shot of the game (direct hit) and films the cinematic
import { chromium } from 'playwright';
const [biome = 'verdant', weapon = 'thunderhead', size = '1920x1080'] = process.argv.slice(2);
const [vw, vh] = size.split('x').map(Number);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: vw, height: vh } });
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.goto(`http://127.0.0.1:5180/?play=cpu&biome=${biome}&seed=3&mute=1`);
await page.waitForTimeout(1500);
const evs = await page.evaluate(w => {
  const cc = window.__cc, g = cc.game.state;
  window.qaEv = [];
  cc.game.events.on?.('*', e => window.qaEv.push(e.type));
  for (let s = 0; s < 20 && g.phase !== 'aiming'; s += 0.1) cc.skip(0.1);
  for (const t of g.tanks) for (const k in t.ammo) t.ammo[k] = 0;
  const t = g.tanks[g.activePlayer], e = g.tanks[1 - g.activePlayer];
  t.ammo[w] = 1; t.weapon = w;
  let b = null;
  for (let a = 25; a <= 80; a += 1) for (let p = 30; p <= 100; p += 0.5) { t.angle = e.x > t.x ? a : 180 - a; t.power = p; const P = cc.game.aimGuide(6000), l = P[P.length - 1]; if (!l) continue; const d = Math.hypot(l.x - e.x, l.y - (e.y - 10)); if (!b || d < b.d) b = { d, a: t.angle, p }; }
  return { b, ok: cc.fire(b.a, b.p, w) };
}, weapon);
console.log(JSON.stringify(evs));
for (let i = 0; i < 10; i++) {
  await page.waitForTimeout(350);
  const info = await page.evaluate(() => ({ ph: window.__cc.game.state.phase, n: window.__cc.game.state.projectiles.length, ts: window.__cc.time?.scale ?? window.__cc.time?.timeScale }));
  await page.screenshot({ path: `shots/qa-visual/final-${biome}-${weapon}-${size}-${i}.png` });
  console.log(i, JSON.stringify(info));
}
await browser.close();
