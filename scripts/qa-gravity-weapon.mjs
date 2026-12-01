#!/usr/bin/env node
// QA: hard-CPU planned turn-1 shot with a single weapon, gravity vs classic, over several seeds.
// Reports damage to the foe and how many projectiles were absorbed by bodies.
// node scripts/qa-gravity-weapon.mjs [--weapon starfall] [--seeds 12]
import { chromium } from 'playwright';
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const weapons = opt('weapon', 'starfall,ember,trident,fireworks').split(','), N = Number(opt('seeds', 12));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
await page.goto('http://127.0.0.1:5180/?play=duel&mute=1&quality=low&nopost=1');
await page.waitForTimeout(2000);
for (const weapon of weapons) for (const mode of ['gravity', 'classic']) {
  const r = await page.evaluate(async ([weapon, mode, N]) => {
    const { planShot } = await import('/src/sim/ai.ts');
    const { Rng } = await import('/src/core/rng.ts');
    const cc = window.__cc; cc.setTimeScale(0);
    let dmg = 0, absorbed = 0, hits = 0, n = 0;
    for (let seed = 1; seed <= N; seed++) {
      cc.start({ mode, biome: mode === 'gravity' ? (seed % 2 ? 'nebula' : 'galaxy') : 'verdant', seed, crates: false });
      const g = cc.game;
      for (let k = 0; k < 600 && !(g.state.phase === 'aiming' && g.state.phaseTime > 0.2); k++) cc.skip(1 / 60);
      const st = g.state, me = st.tanks[st.activePlayer];
      const saved = { ...me.ammo };
      for (const k of Object.keys(me.ammo)) me.ammo[k] = k === weapon ? 1 : 0;
      const plan = planShot(st, st.activePlayer, 'hard', new Rng(seed), undefined, false);
      Object.assign(me.ammo, saved);
      let d = 0, a = 0;
      const off = g.events.on(e => { if (e.type === 'damage' && e.target !== st.activePlayer) d += e.amount; if (e.type === 'bodyImpact') a++; });
      const shooter = st.activePlayer;
      cc.fire(plan.angle, plan.power, weapon);
      for (let k = 0; k < 60 * 25 && g.state.activePlayer === shooter && g.state.phase !== 'aiming'; k++) cc.skip(1 / 60);
      for (let k = 0; k < 120 && !(g.state.phase === 'aiming'); k++) cc.skip(1 / 60);
      off?.();
      dmg += d; absorbed += a; if (d > 0) hits++; n++;
    }
    return { weapon, mode, n, avgDmg: +(dmg / n).toFixed(1), hitRate: +(hits / n).toFixed(2), absorbedProjectiles: absorbed };
  }, [weapon, mode, N]);
  console.log(JSON.stringify(r));
}
await browser.close();
