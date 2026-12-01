export default async function ({ page, measure, shot, log }) {
  const gpu = await page.evaluate(() => {
    const c = document.createElement('canvas'); const gl = c.getContext('webgl2');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return { renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER), dpr: devicePixelRatio,
      canvases: [...document.querySelectorAll('canvas')].map(c => `${c.width}x${c.height}`) };
  });
  log('[gpu]', JSON.stringify(gpu));
  await measure(4000, 'idle-aiming');
  await shot('idle-' + (await page.evaluate(() => location.search)).replace(/[^a-z0-9]+/gi, '_') + '.png');
}
