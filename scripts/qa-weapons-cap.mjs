#!/usr/bin/env node
/**
 * QA: fire one weapon with optional setup and capture a dense frame sequence (slowed down).
 *   node scripts/qa-weapons-cap.mjs --weapon tesla --out shots/qa-weapons/x [--biome verdant] [--seed 7]
 *     [--setup "js"] [--angle a --power p | auto] [--scale 0.4] [--every 250] [--count 16] [--delay 0]
 *     [--query "&quality=high"] [--size 1600x900] [--post "js"]
 * Frames: <out>/<name>-1..N.png ; prints JSON with scores and the result of --post.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const opt = (n, f) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : f; };
const weapon = opt('weapon', 'ember');
const out = resolve(opt('out', 'shots/qa-weapons/cap'));
const name = opt('name', weapon);
const biome = opt('biome', 'verdant');
const seed = opt('seed', '7');
const setup = opt('setup', '');
const scale = Number(opt('scale', '0.4'));
const every = Number(opt('every', '250'));
const count = Number(opt('count', '16'));
const delay = Number(opt('delay', '0'));
const query = opt('query', '');
const post = opt('post', '');
const [vw, vh] = opt('size', '1600x900').split('x').map(Number);
mkdirSync(out, { recursive: true });

const AUTO = `(() => {
  const g = window.__cc.game, s = g.state;
  const me = s.tanks[s.activePlayer], foe = s.tanks[1 - s.activePlayer];
  const dir = foe.x > me.x ? 1 : -1;
  let best = null;
  for (let a = 20; a <= 75; a += 2.5) for (let p = 15; p <= 100; p += 1) {
    g.setAngle(dir > 0 ? a : 180 - a); g.setPower(p);
    const path = g.aimGuide(9000); if (!path.length) continue;
    const e = path[path.length - 1];
    const d = Math.abs(e.x - foe.x) + Math.abs(e.y - foe.y) * 0.35;
    if (!best || d < best.d) best = { angle: me.angle, power: me.power, d };
  }
  return best;
})()`;

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: vw, height: vh } });
const errors = [];
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e.stack || e.message)));
await page.goto(`http://127.0.0.1:5180/?play=duel&biome=${biome}&seed=${seed}&weapon=${weapon}&mute=1${query}`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__cc && window.__cc.game && window.__cc.game.canControl(), null, { timeout: 20000 });
let setupRes = null;
if (setup) setupRes = await page.evaluate(setup);
await page.waitForTimeout(400);
let aim;
if (opt('angle', 'auto') === 'auto') { await page.evaluate(`window.__cc.game.selectWeapon('${weapon}')`); aim = await page.evaluate(AUTO); }
else aim = { angle: Number(opt('angle', '45')), power: Number(opt('power', '60')) };
const before = await page.evaluate(() => window.__cc.game.state.tanks.map(t => t.score));
const fired = await page.evaluate(([a, p, w]) => window.__cc.fire(a, p, w), [aim?.angle ?? 45, aim?.power ?? 60, weapon]);
await page.evaluate(s => window.__cc.setTimeScale(s), scale);
if (delay) await page.waitForTimeout(delay);
for (let i = 1; i <= count; i++) {
  await page.screenshot({ path: `${out}/${name}-${i}.png` });
  await page.waitForTimeout(every);
}
await page.evaluate(() => window.__cc.setTimeScale(1));
await page.waitForTimeout(Number(opt('tail', '3000')));
const after = await page.evaluate(() => window.__cc.game.state.tanks.map(t => t.score));
const postRes = post ? await page.evaluate(post) : null;
console.log(JSON.stringify({ weapon, fired, aim, setupRes, before, after, post: postRes, errors }));
await browser.close();
