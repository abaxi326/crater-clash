#!/usr/bin/env node
/**
 * Integration screenshot tour (headless Chrome, one browser):
 *   node sandbox/integration-tour.mjs <part> [--out dir] [--size WxH] [--base url]
 * parts: layouts | asteroids | weapons | variation | menus | picker | fps
 * Retries a part's page load when a dev-server reload interrupts it.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const part = argv[0];
const outDir = resolve(opt('out', `${process.env.TEMP ?? '.'}/cc-tour`));
const base = opt('base', 'http://127.0.0.1:5180');
const [vw, vh] = opt('size', '1280x720').split('x').map(Number);
const only = opt('only', '');
mkdirSync(outDir, { recursive: true });
const errors = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: Number(opt('dpr', '1')) });
const page = await ctx.newPage();
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e.stack || e.message)));
const shot = async name => { await page.screenshot({ path: `${outDir}/${name}.png` }); console.log('shot', name); };
const open = async (q = '') => {
  await page.goto(`${base}/?mute=1${q}`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__cc?.game?.state?.phase, null, { timeout: 60000 });
  await page.waitForTimeout(800);
};
const start = async cfg => {
  await page.evaluate(c => { window.__cc.start(c); window.__cc.setTimeScale(0); window.__cc.skip(2.6); }, cfg);
  await page.waitForTimeout(400);
};
/** Advance the sim in 1/60 s steps until pred(state, log) or `max` seconds. */
const until = (pred, max = 12) => page.evaluate(([p, m]) => {
  const f = new Function('st', 'log', `return (${p})(st, log)`);
  const g = window.__cc.game;
  for (let t = 0; t < m; t += 1 / 60) {
    if (f(g.state, window.__tour)) return t;
    window.__cc.skip(1 / 60);
  }
  return -1;
}, [pred.toString(), max]);
const hook = () => page.evaluate(() => {
  window.__tour = { ev: {}, last: {} };
  if (!window.__tourHooked) {
    window.__tourHooked = true;
    window.__cc.game.events.on(e => { const l = window.__tour; l.ev[e.type] = (l.ev[e.type] ?? 0) + 1; l.last[e.type] = e; });
  }
});
const aimFire = (weapon, aim) => page.evaluate(async ([w, aim]) => {
  const { planShot } = await import('/src/sim/ai.ts');
  const { Rng } = await import('/src/core/rng.ts');
  const st = window.__cc.game.state, me = st.tanks[st.activePlayer];
  let a = aim;
  if (!a) {
    const saved = { ...me.ammo };
    for (const k of Object.keys(me.ammo)) me.ammo[k] = k === w ? 1 : 0;
    try { a = planShot(st, st.activePlayer, 'hard', new Rng(7), undefined, false); } finally { Object.assign(me.ammo, saved); }
  }
  return { ok: window.__cc.fire(a.angle, a.power, w), angle: a.angle, power: a.power };
}, [weapon, aim ?? null]);

try {
  if (part === 'layouts') {
    await open();
    const layouts = ['rolling', 'mesas', 'canyon', 'twinSummits', 'terraces', 'basin', 'arches', 'caverns'];
    for (const biome of (opt('biomes', 'verdant,cinder')).split(',')) {
      for (const terrain of layouts) {
        await start({ mode: 'classic', biome, terrain, seed: Number(opt('seed', '4')), arsenal: 15 });
        await shot(`layout-${biome}-${terrain}`);
      }
    }
  } else if (part === 'asteroids') {
    await open();
    for (const [biome, seed] of [['nebula', 3], ['galaxy', 8], ['nebula', 21]]) {
      await start({ mode: 'gravity', biome, seed, arsenal: 15, crates: false });
      await shot(`asteroids-${biome}-${seed}`);
    }
  } else if (part === 'weapons' || part === 'variation') {
    await open();
    // weapon, flight time (s after fire), impact predicate, extra seconds after it
    const plan = part === 'weapons' ? [
      ['meteor', 0.6, (st, l) => (l.ev.meteor ?? 0) >= 4, 0.25],
      ['domino', 0.6, (st, l) => (l.ev.chain ?? 0) >= 3, 0.05],
      ['hydra', 0.5, (st, l) => (l.ev.split ?? 0) >= 2, 0.25],
      ['acid', 0.5, (st, l) => (l.ev.acid ?? 0) >= 1, 1.2],
      ['rampart', 0.5, (st, l) => (l.ev.wall ?? 0) >= 1, 0.35],
      ['caldera', 0.6, (st, l) => (l.ev.eruption ?? 0) >= 3, 0.15],
      ['sinkhole', 0.5, (st, l) => (l.ev.sinkhole ?? 0) >= 1, 0.45],
    ] : [
      ['thunderhead', 0.6, (st, l) => (l.ev.explosion ?? 0) >= 1, 0.12],
      ['sunbeam', 0.6, (st, l) => l.last.beam?.phase === 'mark', 0.5],
      ['sunbeam', 0.6, (st, l) => l.last.beam?.phase === 'fire', 0.2],
      ['seeker', 0.4, (st, l) => (l.ev.lockOn ?? 0) >= 1, 0.35],
      ['ember', 0.45, (st, l) => (l.ev.explosion ?? 0) >= 1, 0.05],
      ['ricochet', 0.4, (st, l) => (l.ev.bounce ?? 0) >= 2, 0.2],
      ['trident', 0.4, (st, l) => (l.ev.split ?? 0) >= 1, 0.25],
    ];
    const seen = {};
    for (const [w, flight, pred, extra] of plan) {
      if (only && !only.split(',').includes(w)) continue;
      const tag = seen[w] ? `${w}-${++seen[w]}` : (seen[w] = 1, w);
      await start({ mode: 'classic', biome: opt('biome', 'verdant'), seed: Number(opt('seed', '3')), arsenal: 'all', terrain: opt('terrain', 'rolling') });
      await hook();
      const f = await aimFire(w);
      console.log(w, JSON.stringify(f));
      await page.evaluate(s => window.__cc.skip(s), flight);
      await page.waitForTimeout(250);
      await shot(`${part}-${tag}-flight`);
      const t = await until(pred, 14);
      console.log(' impact at', t);
      await page.evaluate(s => window.__cc.skip(s), extra);
      await page.waitForTimeout(250);
      await shot(`${part}-${tag}-impact`);
    }
  } else if (part === 'menus') {
    await open();
    for (const s of ['settings', 'setup', 'help']) {
      await page.evaluate(m => window.__cc.menus.show(m), s);
      await page.waitForTimeout(900);
      await shot(`menu-${s}-${vw}x${vh}`);
    }
    // How to Play: second tab (Arsenal) too.
    await page.evaluate(() => document.querySelectorAll('.mn-tab')[1]?.click());
    await page.waitForTimeout(700);
    await shot(`menu-help-arsenal-${vw}x${vh}`);
  } else if (part === 'picker') {
    await open();
    for (const arsenal of [15, 'all']) {
      await start({ mode: 'classic', biome: 'verdant', seed: 5, arsenal });
      await page.evaluate(() => window.__cc.setTimeScale(1));
      await page.waitForFunction(() => window.__cc.game.canControl(), null, { timeout: 30000 });
      await page.evaluate(() => window.__cc.hud.toggleWeaponPicker(true));
      await page.waitForTimeout(800);
      await shot(`picker-${arsenal}-${vw}x${vh}`);
      await page.evaluate(() => window.__cc.hud.toggleWeaponPicker(false));
    }
  } else if (part === 'fps') {
    await open('&quality=high');
    for (const w of (opt('weapons', 'caldera,meteor,acid')).split(',')) {
      await start({ mode: 'classic', biome: 'verdant', seed: 3, arsenal: 'all', terrain: 'rolling' });
      await hook();
      await aimFire(w);
      await page.evaluate(() => window.__cc.setTimeScale(1));
      await page.waitForTimeout(Number(opt('lead', '900')));
      const fps = await page.evaluate(ms => new Promise(r => {
        let n = 0, worst = 0, prev = performance.now();
        const t0 = prev;
        const f = now => { n++; worst = Math.max(worst, now - prev); prev = now; if (now - t0 < ms) requestAnimationFrame(f); else r({ fps: n / ((now - t0) / 1000), worstMs: worst, hazards: window.__cc.game.state.hazards.length, proj: window.__cc.game.state.projectiles.length, q: window.__cc.renderer.stats?.() }); };
        requestAnimationFrame(f);
      }), 3000);
      console.log('fps', w, JSON.stringify(fps));
      await shot(`fps-${w}`);
    }
  }
} catch (err) {
  errors.push(`harness: ${err.stack || err.message}`);
  await shot('99-error').catch(() => undefined);
} finally {
  await browser.close();
}
for (const e of errors) console.log('ERROR', e);
console.log(`[tour ${part}] ${errors.length} errors`);
if (errors.length) process.exit(2);
