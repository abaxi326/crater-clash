// Many collapsing craters: carve a field of tunnels under the surface, destabilize the whole width,
// and measure frames + subsystem JS time while the ground settles.
import { readFileSync } from 'node:fs';
export default async function ({ page, measure, shot, sleep, log }) {
  await page.evaluate(readFileSync(new URL('./qa-perf-prof.js', import.meta.url), 'utf8'));
  await sleep(2500);
  const info = await page.evaluate(() => {
    const st = __cc.game.state, T = st.terrain; const t0 = performance.now(); let n = 0;
    for (let x = 60; x < T.w - 60; x += 70) {
      const s = T.heightAt(x);
      T.carveCircle(x, s + 70, 42); T.carveCircle(x + 30, s + 150, 36); n += 2;
      __cc.renderer.handleEvent({ type: 'explosion', weapon: 'starfall', kind: 'heavy', x, y: s + 70, radius: 42, owner: 0, primary: false }, st);
    }
    const carveMs = performance.now() - t0;
    T.destabilize(0, T.w);
    __prof.reset();
    return { w: T.w, h: T.h, craters: n, carveMs: Math.round(carveMs) };
  });
  log('[collapse]', JSON.stringify(info));
  await sleep(300); await shot('collapse-0.3s.png');
  await measure(4000, 'collapsing');
  log('[prof]', JSON.stringify(await page.evaluate(() => __prof.report())));
  await shot('collapse-end.png');
}
