import { readFileSync } from 'node:fs';
export default async function ({ page, measure, shot, sleep, log }) {
  await page.evaluate(readFileSync(new URL('./qa-perf-spikes.js', import.meta.url), 'utf8'));
  await page.evaluate(readFileSync(new URL('./qa-perf-census.js', import.meta.url), 'utf8'));
  await measure(4000, 'menu-over-attract x1');
  await page.evaluate(n => __cc.setTimeScale(n), Number(process.env.QA_TS || 4));
  const seeds = new Set();
  for (let i = 0; i < Number(process.env.QA_N || 12); i++) {
    const r = await measure(10000, `ts${process.env.QA_TS || 4} #${i}`);
    const s = await page.evaluate(() => ({ seed: __cc.game.state.seed, turn: __cc.game.state.turn, phase: __cc.game.state.phase, nan: __nanCheck().filter(x => !x.includes('highY')),
      mem: performance.memory && Math.round(performance.memory.usedJSHeapSize / 1048576), spikes: __spikes.length }));
    seeds.add(s.seed); log('[state]', JSON.stringify(s));
  }
  log('[games]', seeds.size, '[spikes>100ms]', JSON.stringify(await page.evaluate(() => __spikes.slice(-15))));
}
