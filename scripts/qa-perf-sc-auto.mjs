// 'auto' quality: synthetic barrage of explosion events (QA_RATE per s) for QA_SEC s; logs tier changes,
// the frame time of the tier switch itself, and whether the tier recovers after the barrage stops.
export default async function ({ page, measure, sleep, log }) {
  const rate = Number(process.env.QA_RATE || 5), sec = Number(process.env.QA_SEC || 20);
  await page.evaluate(([rate, sec]) => {
    window.__q = [];
    let last = performance.now(), prevQ = __cc.renderer.quality;
    const t0 = last;
    const f = now => {
      const dt = now - last; last = now;
      const q = __cc.renderer.quality;
      if (q !== prevQ) { __q.push({ t: Math.round(now - t0), from: prevQ, to: q, dt: Math.round(dt) }); prevQ = q; }
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
    const kinds = ['heavy', 'fire', 'void', 'firework', 'beam'];
    let n = 0;
    const id = setInterval(() => {
      const st = __cc.game.state;
      const x = 300 + Math.random() * (st.terrain.w - 600);
      const y = st.terrain.heightAt ? st.terrain.heightAt(x) : 600;
      __cc.renderer.handleEvent({ type: 'explosion', weapon: ['starfall', 'magma', 'singularity', 'fireworks', 'sunbeam'][n % 5],
        kind: kinds[n % 5], x, y, radius: 90, owner: 0, primary: true }, st);
      n++;
    }, 1000 / rate);
    setTimeout(() => clearInterval(id), sec * 1000);
  }, [rate, sec]);
  for (let i = 0; i < sec / 4; i++) await measure(4000, `barrage t=${i * 4}s`);
  log('[tier-changes]', JSON.stringify(await page.evaluate(() => __q)));
  await sleep(8000);
  await measure(3000, 'after barrage (quiet)');
  log('[tier-changes-final]', JSON.stringify(await page.evaluate(() => __q)));
}
