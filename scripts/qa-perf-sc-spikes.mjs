import { readFileSync } from 'node:fs';
const AIM = readFileSync(new URL('./qa-perf-sc-impacts.mjs', import.meta.url), 'utf8').match(/const AIM = `([\s\S]*?)`;/)[1];
export default async function ({ page, measure, shot, sleep, log }) {
  await page.evaluate(readFileSync(new URL('./qa-perf-spikes.js', import.meta.url), 'utf8'));
  const weapons = (process.env.QA_WEAPONS || 'magma').split(',');
  for (const w of weapons) {
    for (let i = 0; i < 300; i++) { if (await page.evaluate(() => __cc.game.state.phase === 'aiming')) break; await sleep(100); }
    const aim = await page.evaluate(AIM);
    const t0 = await page.evaluate(() => performance.now());
    const ok = await page.evaluate(([a, p, w]) => __cc.fire(a, p, w), [aim.angle, aim.power, w]);
    await measure(Number(process.env.QA_MS || 5000), `${w} ok=${ok}`);
    const sp = await page.evaluate(t0 => ({ spikes: __spikes.filter(s => s.t > t0).map(s => ({ ...s, t: s.t - Math.round(t0) })),
      lt: __lt2.filter(l => l[0] > t0).map(l => [l[0] - Math.round(t0), l[1]]) }), t0);
    log('[spikes]', w, JSON.stringify(sp));
  }
}
