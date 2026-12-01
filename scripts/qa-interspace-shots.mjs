#!/usr/bin/env node
/**
 * Interspace screenshot tour (headless Chrome): Gravity Well setup with crates disabled, aiming with flow
 * lines and the capped guide (heavy and light weapons), a Comet in flight right after a slingshot (gold
 * trail), and a Classic regression frame. Prints console errors; exit code 2 on errors.
 *
 *   node scripts/qa-interspace-shots.mjs [--out shots/interspace] [--size 1920x1080] [--biome galaxy] [--seed 7]
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const outDir = resolve(opt('out', 'shots/interspace'));
const [vw, vh] = opt('size', '1920x1080').split('x').map(Number);
const biome = opt('biome', 'galaxy');
const seed = opt('seed', '7');
const base = opt('base', 'http://127.0.0.1:5180');
mkdirSync(outDir, { recursive: true });

const errors = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: vw, height: vh } });
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e.stack || e.message)));
const shot = async name => { await page.screenshot({ path: `${outDir}/${name}.png` }); console.log('  shot', name); };
const ready = () => page.waitForFunction(() => window.__cc?.game?.canControl() && window.__cc.game.state.phaseTime > 0.4,
  null, { timeout: 30000 });

try {
  // 1. Setup in Gravity Well: the crates switch is disabled.
  await page.goto(`${base}/?mute=1`, { waitUntil: 'load' });
  await page.evaluate(() => sessionStorage.setItem('cc.gameMode', 'gravity'));
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__cc?.menus, null, { timeout: 30000 });
  await page.evaluate(() => window.__cc.menus.show('setup'));
  await page.waitForTimeout(1200);
  await shot('01-setup-gravity');
  const crates = await page.evaluate(() => {
    const row = [...document.querySelectorAll('#overlay *')].find(e => /supply drops in deep space/i.test(e.textContent ?? '') && e.children.length < 4);
    return row ? row.textContent.trim().slice(0, 80) : null;
  });
  console.log('crates row', crates);
  if (!crates) errors.push('setup: no "No supply drops in deep space" note in Gravity Well');

  // 2. Aiming: flow lines at full intensity and the capped guide, heavy vs light weapon.
  for (const w of ['singularity', 'starfall']) {
    await page.goto(`${base}/?play=cpu&mode=gravity&biome=${biome}&seed=${seed}&mute=1&weapon=${w}`, { waitUntil: 'load' });
    await ready();
    await page.evaluate(() => { const t = window.__cc.game.state.tanks[0]; t.angle = 52; t.power = 72; });
    await page.waitForTimeout(900);
    await shot(`02-aim-${w}`);
  }

  // 3. A Comet that slingshots: search the (uncapped) path for a swing-by that ends near the rival.
  await page.goto(`${base}/?play=cpu&mode=gravity&biome=${biome}&seed=${seed}&mute=1&weapon=comet`, { waitUntil: 'load' });
  await ready();
  const plan = await page.evaluate(async () => {
    const { SLINGSHOT_RANGE } = await import('/src/core/constants.ts');
    const g = window.__cc.game, st = g.state, me = st.tanks[0], foe = st.tanks[1];
    const keep = st.config.mode;
    st.config.mode = 'classic'; // lift the Gravity Well guide cap for planning only
    me.weapon = 'comet';
    let best = null;
    try {
      for (let a = 5; a <= 175; a += 1.5) {
        for (let p = 35; p <= 100; p += 2.5) {
          me.angle = a; me.power = p;
          const pts = g.aimGuide(1e6);
          if (pts.length < 3) continue;
          let sling = 0;
          for (const b of st.bodies) {
            const r = b.radius * SLINGSHOT_RANGE;
            if (pts.some(q => Math.hypot(q.x - b.x, q.y - b.y) < r)) sling++;
          }
          const end = pts[pts.length - 1];
          const onBody = st.bodies.some(b => Math.hypot(end.x - b.x, end.y - b.y) < b.radius + 3);
          if (!sling || onBody) continue;
          const miss = Math.hypot(end.x - foe.x, end.y - foe.y);
          const score = miss - sling * 40;
          if (!best || score < best.score) best = { angle: a, power: p, sling, miss: Math.round(miss), score };
        }
      }
    } finally { st.config.mode = keep; }
    return best;
  });
  console.log('comet plan', JSON.stringify(plan));
  if (plan) {
    await page.evaluate(() => {
      window.__sl = { at: 0, skill: null };
      window.__cc.game.events.on(e => {
        if (e.type === 'slingshot' && !window.__sl.at) window.__sl.at = performance.now();
        if (e.type === 'skillShot' && !window.__sl.skill) window.__sl.skill = e;
      });
    });
    await page.evaluate(([a, p]) => window.__cc.fire(a, p, 'comet'), [plan.angle, plan.power]);
    await page.waitForFunction(() => window.__sl.at > 0, null, { timeout: 20000 });
    await page.waitForTimeout(420);
    await page.evaluate(() => window.__cc.setTimeScale(0));
    await page.waitForTimeout(150);
    await shot('03-comet-after-slingshot');
    await page.evaluate(() => window.__cc.setTimeScale(1));
    await page.waitForFunction(() => window.__cc.game.state.projectiles.length === 0, null, { timeout: 20000 }).catch(() => undefined);
    await page.waitForTimeout(500);
    await shot('04-comet-impact');
    console.log('comet skillShot', JSON.stringify(await page.evaluate(() => window.__sl.skill)));
  } else errors.push('no slingshot Comet path found');

  // 4. Classic regression.
  await page.goto(`${base}/?play=cpu&mode=classic&biome=verdant&seed=11&mute=1`, { waitUntil: 'load' });
  await ready();
  await page.waitForTimeout(800);
  await shot('05-classic');
} catch (err) {
  errors.push(`harness: ${err.stack || err.message}`);
  await shot('99-error').catch(() => undefined);
} finally {
  await browser.close();
}
for (const e of errors) console.log('ERROR', e);
console.log(`[interspace-shots] ${errors.length} errors; shots in ${outDir}`);
if (errors.length) process.exit(2);
