// Live settings toggles, resizes and visibility changes mid-explosion.
import { readFileSync } from 'node:fs';
const AIM = readFileSync(new URL('./qa-perf-sc-impacts.mjs', import.meta.url), 'utf8').match(/const AIM = `([\s\S]*?)`;/)[1];
export default async function ({ page, measure, shot, sleep, log }) {
  await page.evaluate(readFileSync(new URL('./qa-perf-census.js', import.meta.url), 'utf8'));
  const set = patch => page.evaluate(p => { const a = __cc.menus.actions; a.applySettings({ ...a.getSettings(), ...p }); }, patch);
  const info = async label => {
    const r = await page.evaluate(() => ({ q: __cc.renderer.quality, st: __cc.renderer.stats(), nan: __nanCheck(), phase: __cc.game.state.phase,
      paused: __cc.game.state.paused, menu: __cc.menus.current(),
      canv: [...document.querySelectorAll('canvas')].filter(c => c.isConnected).map(c => `${c.width}x${c.height}:${getComputedStyle(c).display}/${getComputedStyle(c).visibility}/${getComputedStyle(c).opacity}`) }));
    log(`[${label}]`, JSON.stringify(r));
  };
  const fire = async w => {
    for (let i = 0; i < 300; i++) { if (await page.evaluate(() => __cc.game.state.phase === 'aiming' && !__cc.game.state.paused)) break; await sleep(100); }
    const aim = await page.evaluate(AIM);
    return page.evaluate(([a, p, w]) => __cc.fire(a, p, w), [aim.angle, aim.power, w]);
  };
  await info('start');
  log('fire', await fire('starfall')); await sleep(900);
  await set({ postFx: false }); await sleep(150); await info('postFx-off'); await shot('tg-1-postoff.png');
  await set({ postFx: true }); await sleep(150); await info('postFx-on'); await shot('tg-2-poston.png');
  await set({ quality: 'low' }); await sleep(150); await info('q-low'); await shot('tg-3-low.png');
  await set({ quality: 'medium' }); await sleep(150); await info('q-med');
  await set({ quality: 'high' }); await sleep(150); await info('q-high');
  await set({ reducedMotion: true }); await sleep(150); await info('rm-on');
  await set({ reducedMotion: false });
  log('fire', await fire('fireworks')); await sleep(700);
  await page.setViewportSize({ width: 900, height: 1600 }); await sleep(300); await info('portrait'); await shot('tg-4-portrait.png');
  await page.setViewportSize({ width: 2560, height: 1080 }); await sleep(300); await info('ultrawide'); await shot('tg-5-ultra.png');
  await page.setViewportSize({ width: 320, height: 200 }); await sleep(300); await info('tiny'); await shot('tg-6-tiny.png');
  await page.setViewportSize({ width: 1600, height: 900 }); await sleep(300); await info('back');
  // Tab hide/show mid flight.
  log('fire', await fire('magma')); await sleep(400);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(1500); await info('hidden');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(500); await info('shown'); await shot('tg-7-shown.png');
  await page.evaluate(() => __cc.menus.actions.resume()); await sleep(5000); await info('resumed');
  await measure(2000, 'after-all');
  await shot('tg-8-end.png');
}
