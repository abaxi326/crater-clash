export default async function ({ page, shot, sleep, log, measure }) {
  await sleep(3000);
  await page.evaluate(() => { const s = __cc.game.state; s.tanks[0].score = 120; s.tanks[1].score = 80; __cc.menus.show('matchOver', s); });
  await sleep(2600);
  const dims = () => page.evaluate(() => { const c = document.querySelector('.mn-confetti'); const r = c.getBoundingClientRect(); return [c.width, c.height, Math.round(r.width), Math.round(r.height)]; });
  log('[confetti before]', JSON.stringify(await dims()));
  await page.setViewportSize({ width: 800, height: 1200 });
  await sleep(250);
  log('[confetti after portrait resize]', JSON.stringify(await dims()));
  await shot('results-resized-portrait.png');
  await measure(2000, 'results screen');
}
