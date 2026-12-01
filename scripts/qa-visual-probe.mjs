// node scripts/qa-visual-probe.mjs <biome> <seed>: plays most of a game (both sides fire at the enemy),
// then counts translucent pixels buried inside solid ground (visible as dotted seams).
import { chromium } from 'playwright';
const [biome = 'verdant', seed = '7'] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(`http://127.0.0.1:5180/?play=cpu&biome=${biome}&seed=${seed}&mute=1`);
await page.waitForTimeout(1500);
const r = await page.evaluate(() => {
  const cc = window.__cc;
  const aim = () => { const g = cc.game.state, t = g.tanks[g.activePlayer], e = g.tanks[1 - g.activePlayer]; let b = null;
    for (let a = 25; a <= 80; a += 5) for (let p = 30; p <= 100; p += 2) { t.angle = e.x > t.x ? a : 180 - a; t.power = p; const P = cc.game.aimGuide(6000), l = P[P.length - 1]; if (!l) continue; const d = Math.hypot(l.x - e.x, l.y - e.y); if (!b || d < b.d) b = { d, a: t.angle, p }; }
    return b || { a: 60, p: 70 }; };
  for (let i = 0; i < 600; i++) { const g = cc.game.state; if (g.phase === 'matchOver') break;
    if (g.phase === 'aiming') { const t = g.tanks[g.activePlayer]; const w = Object.keys(t.ammo).find(k => t.ammo[k] > 0 && k !== 'aegis' && k !== 'blink') || Object.keys(t.ammo).find(k => t.ammo[k] > 0); const b = aim(); cc.fire(b.a, b.p, w); }
    cc.skip(0.5); }
  const T = cc.game.state.terrain, H = T.h, px = T.px;
  let buried = 0; const spots = [];
  for (let x = 0; x < T.w; x++) for (let y = 2; y < H - 2; y++) {
    const a = px[x * H + y] >>> 24; if (a === 255 || a === 0) { if (a === 0 && (px[x*H+y-1]>>>24) > 200 && (px[x*H+y+1]>>>24) > 200 && (px[x*H+y-2]>>>24) > 200) { buried++; if (spots.length < 8 && !spots.some(s => Math.abs(s[0]-x) < 60)) spots.push([x, y, 0]); } continue; }
    if ((px[x * H + y - 1] >>> 24) > 200 && (px[x * H + y - 2] >>> 24) > 200 && (px[x * H + y + 1] >>> 24) > 200) { buried++; if (spots.length < 8 && !spots.some(s => Math.abs(s[0]-x) < 60)) spots.push([x, y, a]); }
  }
  return { phase: cc.game.state.phase, buried, spots, w: T.w, h: H };
});
console.log(JSON.stringify(r));
await browser.close();
