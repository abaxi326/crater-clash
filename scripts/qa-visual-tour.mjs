#!/usr/bin/env node
// QA visual tour: node scripts/qa-visual-tour.mjs <biome> <seed> <WxH> [outdir]
// Captures aiming, mid-flight, impact, CPU turn, late game, final shot, results.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const [biome = 'verdant', seed = '7', size = '1920x1080', outdir = 'shots/qa-visual'] = process.argv.slice(2);
const [vw, vh] = size.split('x').map(Number);
const tag = `${outdir}/${biome}-${size}`;
mkdirSync(outdir, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: vw, height: vh } });
page.on('pageerror', e => console.log('[pageerror]', e.message));
page.on('console', m => { if (m.type() === 'error') console.log('[console.error]', m.text()); });
await page.goto(`http://127.0.0.1:5180/?play=cpu&biome=${biome}&seed=${seed}&mute=1`, { waitUntil: 'load' });
await page.waitForTimeout(1500);
await page.evaluate(() => {
  const cc = window.__cc;
  const HEAVY = ['thunderhead', 'magma', 'starfall', 'trident', 'singularity', 'sunbeam', 'tesla', 'fireworks', 'ember', 'seeker',
    'skipper', 'ricochet', 'burrower', 'faultline', 'earthmaker', 'aegis', 'blink'];
  window.qa = {
    st: () => cc.game.state,
    waitPhase(ph, max = 30) { for (let s = 0; s < max; s += 0.1) { if (cc.game.state.phase === ph) return s; cc.skip(0.1); } return -1; },
    waitAim(player, max = 40) {
      for (let s = 0; s < max; s += 0.1) { const g = cc.game.state; if (g.phase === 'aiming' && g.activePlayer === player) return s; if (g.phase === 'matchOver') return -2; cc.skip(0.1); }
      return -1;
    },
    aim() {
      const g = cc.game.state; const t = g.tanks[g.activePlayer]; const e = g.tanks[1 - g.activePlayer];
      let best = null;
      for (let a = 25; a <= 80; a += 5) for (let p = 30; p <= 100; p += 2) {
        t.angle = e.x > t.x ? a : 180 - a; t.power = p;
        const path = cc.game.aimGuide(6000); const l = path[path.length - 1]; if (!l) continue;
        const d = Math.hypot(l.x - e.x, l.y - e.y);
        if (!best || d < best.d) best = { d, a: t.angle, p };
      }
      if (!best) best = { d: 0, a: e.x > t.x ? 60 : 120, p: 70 }; t.angle = best.a; t.power = best.p; return best;
    },
    weapon() { const g = cc.game.state; const t = g.tanks[g.activePlayer]; return HEAVY.find(w => t.ammo[w] > 0 && w !== 'starfall') || HEAVY.find(w => t.ammo[w] > 0); },
    fire(w) { const b = window.qa.aim(); return { ok: cc.fire(b.a, b.p, w || window.qa.weapon()), ...b }; },
    shotsLeft() { const g = cc.game.state; let n = 0; for (const t of g.tanks) for (const k in t.ammo) n += t.ammo[k]; return n; },
  };
});
const shot = async n => { await page.screenshot({ path: `${tag}-${n}.png` }); console.log('shot', `${tag}-${n}.png`); };
const ev = (f, a) => page.evaluate(f, a);

await ev(() => qa.waitAim(0));
await ev(() => qa.aim());
await page.waitForTimeout(500);
await shot('1-aiming');
console.log(await ev(() => qa.fire('thunderhead')));
await ev(() => window.__cc.skip(0.7));
await page.waitForTimeout(80);
await shot('2-flight');
// step until the shell hits
await ev(() => { for (let i = 0; i < 600; i++) { if (window.__cc.game.state.projectiles.length === 0) break; window.__cc.skip(1 / 60); } window.__cc.skip(0.12); });
await page.waitForTimeout(30);
await shot('3-impact');
await ev(() => window.__cc.skip(0.5));
await shot('3b-impact-later');
await ev(() => qa.waitAim(1));
await ev(() => window.__cc.skip(1.2));
await shot('4-cpu-turn');
// play to late game: both players fire at each other with remaining weapons
const r = await ev(() => {
  const log = [];
  for (let i = 0; i < 600; i++) {
    const g = window.__cc.game.state;
    if (g.phase === 'matchOver') break;
    if (qa.shotsLeft() <= 1 && g.phase === 'aiming') break;
    if (g.phase === 'aiming') { const f = qa.fire(); log.push(f.ok); }
    window.__cc.skip(0.5);
  }
  return { left: qa.shotsLeft(), phase: window.__cc.game.state.phase, scores: window.__cc.game.state.tanks.map(t => t.score), n: log.length };
});
console.log(r);
await page.waitForTimeout(400);
await shot('5-late');
// final shot cinematic in real time
console.log(await ev(() => { qa.waitPhase("aiming", 40); return { ...qa.fire(), left: qa.shotsLeft(), turn: window.__cc.game.state.turn }; }));
for (let i = 0; i < 6; i++) { await page.waitForTimeout(450); await shot(`6-final-${i}`); }
for (let i = 0; i < 20; i++) { const ph = await ev(() => window.__cc.game.state.phase); if (ph === 'matchOver') break; await page.waitForTimeout(500); }
await page.waitForTimeout(2500);
await shot('7-results');
await browser.close();
