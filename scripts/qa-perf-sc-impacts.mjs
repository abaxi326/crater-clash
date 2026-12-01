// Fires each weapon in QA_WEAPONS (comma list) at the foe in turn and measures 5 s of frames after each shot.
const AIM = `(() => {
  const g = window.__cc.game, s = g.state;
  const me = s.tanks[s.activePlayer], foe = s.tanks[1 - s.activePlayer];
  const dir = foe.x > me.x ? 1 : -1; let best = null;
  for (let a = 25; a <= 70; a += 5) for (let p = 20; p <= 100; p += 2) {
    g.setAngle(dir > 0 ? a : 180 - a); g.setPower(p);
    const path = g.aimGuide(8000); if (!path.length) continue;
    const end = path[path.length - 1];
    const d = Math.abs(end.x - foe.x) + Math.abs(end.y - foe.y) * 0.35;
    if (!best || d < best.d) best = { angle: me.angle, power: me.power, d: Math.round(d) };
  }
  return best;
})()`;
export default async function ({ page, measure, shot, sleep, log }) {
  const weapons = (process.env.QA_WEAPONS || 'starfall,fireworks,magma,singularity,sunbeam').split(',');
  await page.evaluate(() => {
    window.__lt = [];
    new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }).observe({ type: 'longtask' });
  });
  for (const w of weapons) {
    for (let i = 0; i < 200; i++) {
      if (await page.evaluate(() => __cc.game.state.phase === 'aiming')) break;
      await sleep(100);
    }
    const aim = await page.evaluate(AIM);
    await page.evaluate(() => { window.__lt = []; });
    const ok = await page.evaluate(([a, p, w]) => __cc.fire(a, p, w), [aim.angle, aim.power, w]);
    let maxP = 0;
    const r = await measure(Number(process.env.QA_MS || 5000), `${w} fired=${ok} aimErr=${aim.d}`);
    const extra = await page.evaluate(() => ({ lt: window.__lt, phase: __cc.game.state.phase, scores: __cc.game.state.tanks.map(t => t.score),
      particles: __cc.renderer.stats().particles }));
    log('[after]', w, JSON.stringify(extra));
    if (process.env.QA_SHOT) await shot(`impact-${w}.png`);
  }
}
