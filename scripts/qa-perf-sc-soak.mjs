// Attract soak: advances simulation with __cc.skip() in chunks; samples phase, NaN, collections, memory.
import { readFileSync } from 'node:fs';
export default async function ({ page, measure, shot, sleep, log }) {
  await page.evaluate(readFileSync(new URL('./qa-perf-census.js', import.meta.url), 'utf8'));
  const chunk = Number(process.env.QA_CHUNK || 20), total = Number(process.env.QA_SIM || 1200);
  const base = await page.evaluate(() => __census());
  let games = 0, lastSeed = null, lastKey = '', stuck = 0, maxStuck = 0;
  const peaks = {};
  const t0 = Date.now();
  for (let sim = 0; sim < total; sim += chunk) {
    const s = await page.evaluate(c => {
      const w0 = performance.now(); __cc.skip(c); const wall = performance.now() - w0;
      const st = __cc.game.state;
      return { wall: Math.round(wall), seed: st.seed, biome: st.biome, turn: st.turn, phase: st.phase, pt: +st.phaseTime.toFixed(1),
        scores: st.tanks.map(t => t.score), mode: __cc.mode, nan: __nanCheck(), parts: __cc.renderer.stats().particles,
        proj: st.projectiles.length, hz: st.hazards.length, crates: st.crates.length,
        mem: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
        dom: document.getElementsByTagName('*').length };
    }, chunk);
    if (s.seed !== lastSeed) { games++; lastSeed = s.seed; }
    const key = s.phase + s.turn;
    if (key === lastKey) { stuck += chunk; maxStuck = Math.max(maxStuck, stuck); } else stuck = 0;
    lastKey = key;
    log(`[soak] sim=${sim + chunk}s game#${games} ${JSON.stringify(s)}`);
    if (s.nan.length) { log('[NAN]', s.nan); await shot(`soak-nan-${sim}.png`); }
    if (s.pt > 20 && !['aiming', 'matchOver'].includes(s.phase)) { log('[STALL?]', s.phase, s.pt); await shot(`soak-stall-${sim}.png`); }
  }
  const end = await page.evaluate(() => __census());
  const grew = Object.entries(end).filter(([k, v]) => v > (base[k] ?? 0) + 20).map(([k, v]) => `${k}:${base[k] ?? '-'}->${v}`);
  log('[census-grew]', JSON.stringify(grew));
  log('[summary]', JSON.stringify({ games, maxStuckSameTurnPhase: maxStuck, wallSec: Math.round((Date.now() - t0) / 1000) }));
  await shot('soak-end.png');
}
