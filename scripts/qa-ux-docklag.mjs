// QA helper: time from "human can control" until the dock FIRE button is actually hittable (each turn).
import { chromium } from 'playwright';
const [size = '1366x768'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: w, height: h } });
await p.goto('http://127.0.0.1:5180/?play=cpu&biome=verdant&seed=3&mute=1');
const measure = () => p.evaluate(() => new Promise(done => {
  const t0 = performance.now(); let ctl0 = -1;
  const tick = () => {
    const now = performance.now();
    const ctl = __cc.game.canControl();
    if (ctl && ctl0 < 0) ctl0 = now;
    if (ctl0 >= 0) {
      const f = document.querySelector('.cc-fire'); const q = f.getBoundingClientRect();
      const t = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2);
      const ok = t && f.contains(t) && getComputedStyle(f).pointerEvents !== 'none';
      if (ok) return done({ waitMs: Math.round(now - ctl0), dockPE: getComputedStyle(document.querySelector('.cc-dock')).pointerEvents });
    }
    if (now - t0 > 30000) return done('timeout');
    requestAnimationFrame(tick);
  };
  tick();
}));
console.log('turn1', await measure());
await p.evaluate(() => __cc.fire(60, 70, 'ember'));
await p.waitForFunction(() => __cc.game.state.activePlayer === 1, null, { timeout: 30000 });
console.log('turn3', await measure());
await b.close();
