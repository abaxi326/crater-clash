export default async function ({ page, shot, sleep, log }) {
  await sleep(2500);
  const r = await page.evaluate(() => {
    const cs = [...document.querySelectorAll('canvas')];
    window.__glc = cs.find(c => c.getContext('webgl2'));
    window.__ext = __glc && __glc.getContext('webgl2').getExtension('WEBGL_lose_context');
    __ext.loseContext();
    return cs.map(c => `${c.className}|${c.width}x${c.height}|${getComputedStyle(c).display}|${getComputedStyle(c).opacity}`);
  });
  log('[canvases]', JSON.stringify(r));
  await sleep(800);
  log('[lost]', JSON.stringify(await page.evaluate(() => ({ st: __cc.renderer.stats(), vis: [...document.querySelectorAll('canvas')].map(c => getComputedStyle(c).display + '/' + getComputedStyle(c).visibility + '/' + getComputedStyle(c).opacity) }))));
  await shot('ctx-lost.png');
  await page.evaluate(() => __ext.restoreContext());
  await sleep(800);
  log('[restored]', JSON.stringify(await page.evaluate(() => __cc.renderer.stats())));
  await shot('ctx-restored.png');
}
