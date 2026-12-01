export default async function ({ page, measure, sleep, log }) {
  await page.evaluate(() => {
    window.__lt = [];
    new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true });
  });
  log('[longtasks-boot]', JSON.stringify(await page.evaluate(() => window.__lt)));
  await sleep(3000);
  await page.evaluate(() => { window.__lt = []; });
  log('[phase]', await page.evaluate(() => __cc.game.state.phase + ' active=' + __cc.game.state.activePlayer));
  await measure(8000, 'idle-steady');
  log('[longtasks-steady]', JSON.stringify(await page.evaluate(() => window.__lt)));
}
