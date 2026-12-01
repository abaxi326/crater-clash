import { readFileSync } from 'node:fs';
const AIM = readFileSync(new URL('./qa-perf-sc-impacts.mjs', import.meta.url), 'utf8').match(/const AIM = `([\s\S]*?)`;/)[1];
export default async function ({ page, measure, shot, sleep, log }) {
  await page.evaluate(readFileSync(new URL('./qa-perf-spikes.js', import.meta.url), 'utf8'));
  await page.evaluate(readFileSync(new URL('./qa-perf-prof.js', import.meta.url), 'utf8'));
  await sleep(2000);
  await page.evaluate(() => __prof.reset());
  await measure(3000, 'idle');
  log('[prof] idle', JSON.stringify(await page.evaluate(() => __prof.report())));
  const weapons = (process.env.QA_WEAPONS || 'starfall,fireworks,magma,singularity,sunbeam').split(',');
  for (const w of weapons) {
    for (let i = 0; i < 300; i++) { if (await page.evaluate(() => __cc.game.state.phase === 'aiming')) break; await sleep(100); }
    const aim = await page.evaluate(AIM);
    await page.evaluate(() => __prof.reset());
    const ok = await page.evaluate(([a, p, w]) => __cc.fire(a, p, w), [aim.angle, aim.power, w]);
    if (process.env.QA_SHOT) { await sleep(Number(process.env.QA_SHOT)); await shot(`prof-${w}.png`); }
    await measure(Number(process.env.QA_MS || 4000), `${w} ok=${ok}`);
    log('[prof]', w, JSON.stringify(await page.evaluate(() => __prof.report())));
  }
}
