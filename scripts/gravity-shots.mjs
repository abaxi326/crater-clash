#!/usr/bin/env node
/**
 * Gravity Well visual tour (headless Chrome): finds seeds with the wanted bodies, then screenshots
 *   gw-start-<biome>      game start (field hint + short aim guide)
 *   gw-aim-<biome>        aiming past a body: the aim guide visibly bends
 *   gw-impact-<kind>      a shot absorbed by a planet / gas giant / moon / black hole
 *   gw-hole-post|nopost   black hole close-up with the lens shader / the 2D fallback (?nopost=1)
 *   gw-setup, gw-main     the setup screen in Gravity Well mode, the main menu
 *
 *   node scripts/gravity-shots.mjs [--out shots/gw] [--size 1600x900] [--only start,aim,impact,hole,menus]
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const outDir = resolve(opt('out', 'shots/gw'));
const [vw, vh] = opt('size', '1600x900').split('x').map(Number);
const base = opt('base', 'http://127.0.0.1:5180');
const only = new Set(opt('only', 'start,aim,impact,hole,menus').split(','));
mkdirSync(outDir, { recursive: true });

const errors = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });

async function open(query) {
  const page = await browser.newPage({ viewport: { width: vw, height: vh } });
  page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e.stack || e.message)));
  await page.goto(`${base}/?mute=1&${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__cc?.game?.state?.phase, null, { timeout: 30000 });
  await page.evaluate(() => {
    window.__gw = {
      /** Starts a vs-CPU gravity game on the first seed (from `from`) whose bodies include `kind`. */
      find(biome, kind, from) {
        for (let seed = from; seed < from + 200; seed++) {
          window.__cc.start({ mode: 'gravity', biome, seed });
          if (!kind || window.__cc.game.state.bodies.some(b => b.kind === kind)) return seed;
        }
        return -1;
      },
      /** Starts the seed (of 1..n) whose visible aim guide bends the most past a body, aimed that way. */
      bestBend(biome, n) {
        let best = null;
        for (let seed = 1; seed <= n; seed++) {
          window.__cc.start({ mode: 'gravity', biome, seed });
          const g = window.__cc.game;
          for (let i = 0; i < 1200 && !g.canControl(); i++) g.update(1 / 60); // through the intro (tanks land)
          const r = window.__gw.aim(null, true);
          if (r && (!best || r.bend > best.bend)) best = { ...r, seed };
        }
        if (best) { window.__cc.start({ mode: 'gravity', biome, seed: best.seed }); }
        return best;
      },
      /** Sets the active tank's aim so the guide ends on a body of `kind` (or bends past one when `pass`). */
      aim(kind, pass) {
        const g = window.__cc.game, st = g.state, me = st.tanks[st.activePlayer];
        me.weapon = 'ember';
        let best = null;
        for (let a = 10; a <= 170; a += 1.5) {
          for (let p = 30; p <= 100; p += 2) {
            me.angle = a; me.power = p;
            const pts = g.aimGuide(pass ? 430 : 1e6);
            const end = pts[pts.length - 1];
            if (!end) continue;
            for (const b of st.bodies) {
              if (kind && b.kind !== kind) continue;
              const onIt = Math.abs(Math.hypot(end.x - b.x, end.y - b.y) - b.radius) < 2.5;
              if (!pass) { if (onIt && (!best || p < best.p)) best = { a, p, n: pts.length }; continue; }
              if (onIt || pts.length < 8) continue;
              // Bend: how far the path turns while near this body (closest approach 1.3-2.2 radii).
              // Only the part the player sees: the 'short' guide (GRAVITY_AIM_GUIDE_SHORT = 420 world units).
              let k = 1, len = 0;
              while (k < pts.length - 1 && len < 400) { len += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y); k++; }
              if (k < 8) continue;
              let dmin = 1e9;
              for (let i = 0; i <= k; i++) dmin = Math.min(dmin, Math.hypot(pts[i].x - b.x, pts[i].y - b.y));
              if (dmin < b.radius * 1.3 || dmin > b.radius * 3) continue;
              const h0 = Math.atan2(pts[3].y - pts[0].y, pts[3].x - pts[0].x);
              const h1 = Math.atan2(pts[k].y - pts[k - 3].y, pts[k].x - pts[k - 3].x);
              const bend = Math.abs(Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0)));
              if (!best || bend > best.bend) best = { a, p, bend };
            }
          }
        }
        if (best) { me.angle = best.a; me.power = best.p; }
        return best;
      },
    };
  });
  return page;
}

const shot = async (page, name, clip) => {
  await page.screenshot({ path: `${outDir}/${name}.png`, ...(clip ? { clip } : {}) });
  console.log('  shot', name);
};
/** Lets the renderer bake bodies and the turn banner fade. */
const settle = async (page, ms = 2600) => {
  await page.waitForFunction(() => window.__cc.game.canControl(), null, { timeout: 30000 });
  await page.waitForTimeout(ms);
};

try {
  if (only.has('start') || only.has('aim')) {
    for (const biome of ['nebula', 'galaxy']) {
      const page = await open(`play=cpu&mode=gravity&biome=${biome}`);
      const seed = await page.evaluate(b => window.__gw.find(b, null, 3), biome);
      await settle(page);
      if (only.has('start')) await shot(page, `gw-start-${biome}`);
      if (only.has('aim')) {
        const b = await page.evaluate(bi => window.__gw.bestBend(bi, 24), biome);
        await settle(page);
        const r = await page.evaluate(() => window.__gw.aim(null, true));
        console.log('  best', JSON.stringify(b));
        console.log(`  ${biome} seed ${seed} aim`, JSON.stringify(r));
        await page.waitForTimeout(400);
        await shot(page, `gw-aim-${biome}`);
      }
      await page.close();
    }
  }
  if (only.has('impact')) {
    for (const [kind, biome, delay] of [['planet', 'nebula', 330], ['gasGiant', 'galaxy', 420], ['moon', 'nebula', 330], ['blackHole', 'galaxy', 560]]) {
      const page = await open(`play=cpu&mode=gravity&biome=${biome}`);
      const seed = await page.evaluate(([b, k]) => window.__gw.find(b, k, 1), [biome, kind]);
      await settle(page, 1800);
      const r = await page.evaluate(k => window.__gw.aim(k, false), kind);
      console.log(`  ${kind} seed ${seed}`, JSON.stringify(r));
      if (!r) { errors.push(`no shot into a ${kind}`); await page.close(); continue; }
      const hit = page.evaluate(() => new Promise(res => {
        const off = window.__cc.game.events.on(e => { if (e.type === 'bodyImpact') { res(e); } });
        void off;
      }));
      await page.evaluate(() => window.__cc.game.fire());
      const e = await Promise.race([hit, new Promise(r => setTimeout(() => r(null), 20000))]);
      if (!e) { errors.push(`${kind}: no bodyImpact`); await page.close(); continue; }
      await page.waitForTimeout(delay);
      await page.evaluate(() => window.__cc.setTimeScale(0));
      await shot(page, `gw-impact-${kind}`);
      await page.close();
    }
  }
  if (only.has('hole')) {
    for (const post of [true, false]) {
      const page = await open(`play=cpu&mode=gravity&biome=galaxy${post ? '' : '&nopost=1'}`);
      const seed = await page.evaluate(() => window.__gw.find('galaxy', 'blackHole', 1));
      await settle(page);
      const bh = await page.evaluate(() => {
        const b = window.__cc.game.state.bodies.find(x => x.kind === 'blackHole');
        const r = window.__cc.renderer;
        const p = r.worldToScreen ? r.worldToScreen(b.x, b.y) : null;
        return { x: b.x, y: b.y, r: b.radius, p };
      });
      console.log(`  hole seed ${seed}`, JSON.stringify(bh));
      await shot(page, `gw-hole-${post ? 'post' : 'nopost'}`);
      if (bh.p) {
        const clip = { x: Math.max(0, bh.p.x - 180), y: Math.max(0, bh.p.y - 120), width: 360, height: 240 };
        await shot(page, `gw-hole-${post ? 'post' : 'nopost'}-zoom`, clip);
      }
      await page.close();
    }
  }
  if (only.has('menus')) {
    const page = await open('');
    await page.waitForTimeout(1500);
    await shot(page, 'gw-main');
    await page.evaluate(() => { sessionStorage.clear(); document.querySelector('.mn-gw').click(); });
    await page.waitForTimeout(1500);
    await shot(page, 'gw-setup');
    await page.close();
  }
} catch (err) {
  errors.push(`harness: ${err.stack || err.message}`);
} finally {
  await browser.close();
}
for (const e of errors) console.log('ERROR', e);
console.log(`[gravity-shots] ${errors.length} errors; shots in ${outDir}`);
if (errors.length) process.exit(2);
