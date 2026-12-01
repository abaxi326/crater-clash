#!/usr/bin/env node
// QA: top clearance of Gravity Well bodies vs the top HUD across seeds and viewports.
// node scripts/qa-gravity-clear.mjs [--seeds 60] [--shots 1]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const N = Number(opt('seeds', 60));
const sizes = opt('sizes', '1920x1080,1366x768,844x390').split(',');
mkdirSync('shots/qa-gravity', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
for (const size of sizes) {
  const [w, h] = size.split('x').map(Number);
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.goto(`http://127.0.0.1:5180/?play=cpu&mode=gravity&biome=nebula&seed=1&mute=1`);
  await page.waitForTimeout(2500);
  const worst = [];
  let solidHits = 0, glowHits = 0, ringHits = 0;
  for (let seed = 1; seed <= N; seed++) {
    const r = await page.evaluate(async (seed) => {
      const cc = window.__cc;
      cc.start({ mode: 'gravity', biome: seed % 2 ? 'nebula' : 'galaxy', seed });
      await new Promise(r => setTimeout(r, 120));
      cc.skip(0.5);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const cam = cc.renderer.camera;
      const dpr = window.devicePixelRatio || 1;
      const rects = [...document.querySelectorAll('.cc-card, .cc-wind, .cc-top__label')]
        .map(e => e.getBoundingClientRect()).filter(r => r.width > 0)
        .map(r => ({ l: r.left, t: r.top, r: r.right, b: r.bottom }));
      const out = [];
      for (const b of cc.game.state.bodies) {
        const c = cam.worldToDevice(b.x, b.y, { x: 0, y: 0 });
        const cx = c.x / dpr, cy = c.y / dpr, s = cam.scale / dpr;
        const ov = (rad) => {
          let worst = -1e9;
          for (const q of rects) {
            // circle-rect overlap depth
            const nx = Math.max(q.l, Math.min(cx, q.r)), ny = Math.max(q.t, Math.min(cy, q.b));
            const d = Math.hypot(cx - nx, cy - ny);
            worst = Math.max(worst, rad - d);
          }
          return worst;
        };
        out.push({ kind: b.kind, x: b.x, y: b.y, r: b.radius, solid: ov(b.radius * s), glow: ov(b.radius * 1.3 * s), ring: ov(b.radius * 2.2 * s), topPx: cy - b.radius * s });
      }
      return out;
    }, seed);
    for (const b of r) {
      if (b.solid > 0) solidHits++;
      if (b.glow > 0) glowHits++;
      if (b.ring > 0) ringHits++;
      worst.push({ seed, ...b });
    }
  }
  worst.sort((a, b) => b.glow - a.glow);
  console.log(`${size}: bodies=${worst.length} solidOverlap=${solidHits} glowOverlap=${glowHits} fieldRingOverlap=${ringHits}`);
  for (const b of worst.slice(0, 5)) console.log('  ', JSON.stringify({ seed: b.seed, kind: b.kind, x: b.x, y: b.y, r: b.r, solid: +b.solid.toFixed(1), glow: +b.glow.toFixed(1), ring: +b.ring.toFixed(1), topPx: +b.topPx.toFixed(1) }));
  const shotSeed = worst[0]?.seed;
  if (shotSeed && Number(opt('shots', 1))) {
    await page.evaluate(async (seed) => { window.__cc.start({ mode: 'gravity', biome: seed % 2 ? 'nebula' : 'galaxy', seed }); await new Promise(r => setTimeout(r, 2600)); }, shotSeed);
    await page.screenshot({ path: `shots/qa-gravity/clear-${size}-seed${shotSeed}.png` });
  }
  await page.close();
}
await browser.close();
