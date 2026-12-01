#!/usr/bin/env node
// QA: body layout stats over many seeds (kinds, counts, look repeats, cross-biome determinism).
import { chromium } from 'playwright';
const N = Number(process.argv[2] || 200);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
await page.goto('http://127.0.0.1:5180/?mute=1');
await page.waitForTimeout(1500);
const res = await page.evaluate(async (N) => {
  const { bodyLook } = await import('/src/render/bodies/looks.ts');
  const cc = window.__cc;
  const stats = { games: 0, count: {}, kinds: {}, dupPlanetStyle: 0, dupGas: 0, dupStyleExamples: [], sameLayoutAcrossBiomes: 0, holeGames: 0, ringGas: 0 };
  for (let seed = 1; seed <= N; seed++) {
    cc.start({ mode: 'gravity', biome: 'nebula', seed });
    const a = cc.game.state.bodies.map(b => ({ ...b }));
    cc.start({ mode: 'gravity', biome: 'galaxy', seed });
    const g = cc.game.state.bodies.map(b => ({ ...b }));
    const same = a.length === g.length && a.every((b, i) => b.kind === g[i].kind && Math.abs(b.x - g[i].x) < 2 && Math.abs(b.y - g[i].y) < 30);
    if (same) stats.sameLayoutAcrossBiomes++;
    stats.games++;
    stats.count[a.length] = (stats.count[a.length] || 0) + 1;
    const styles = [];
    for (const b of a) {
      stats.kinds[b.kind] = (stats.kinds[b.kind] || 0) + 1;
      if (b.kind === 'blackHole') stats.holeGames++;
      if (b.ring) stats.ringGas++;
      const l = bodyLook(b);
      if (b.kind === 'planet') styles.push(l.style);
    }
    if (new Set(styles).size < styles.length) { stats.dupPlanetStyle++; if (stats.dupStyleExamples.length < 5) stats.dupStyleExamples.push([seed, styles.join('/')]); }
  }
  return stats;
}, N);
console.log(JSON.stringify(res, null, 1));
await browser.close();
