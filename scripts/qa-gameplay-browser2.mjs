// QA: deterministic CPU-vs-CPU replay in the browser via __cc.skip (fixed 1/60 steps), then screenshot.
// node scripts/qa-gameplay-browser2.mjs <biome> <seed> <difficulty> <untilJs> <out.png> [extraSkipSeconds]
import { chromium } from 'playwright';
const [biome, seed, diff, until, out, extra] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
await page.goto(`http://127.0.0.1:5180/?play=cpu&mute=1&quality=low`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__cc?.game, null, { timeout: 30000 });
await page.evaluate(([b, s, d]) => {
  window.__cc.setTimeScale(0);
  window.__cc.start({ players: [{ name: 'A', kind: 'cpu', difficulty: d }, { name: 'B', kind: 'cpu', difficulty: d }], biome: b, seed: Number(s), crates: true, attract: false });
  window.__log = [];
  window.__cc.game.events.on(e => { if (e.type === 'tankLanded' || e.type === 'turnStart' || e.type === 'fire') window.__log.push([e.type, window.__cc.game.state.turn, window.__cc.game.state.phase, e.player, Math.round(e.fallDistance ?? 0), e.weapon]); });
}, [biome, seed, diff]);
const cond = new Function('g', 'st', `return ${until};`);
for (let i = 0; i < 4000; i++) {
  const done = await page.evaluate(src => { const g = window.__cc.game; const f = new Function('g', 'st', `return ${src};`); for (let k = 0; k < 60; k++) { if (f(g, g.state)) return true; window.__cc.skip(1 / 60); } return false; }, until);
  if (done) break;
}
if (Number(extra ?? 0) > 0) await page.evaluate(s => window.__cc.skip(s), Number(extra));
await page.screenshot({ path: out });
const st = await page.evaluate(() => { const st = window.__cc.game.state; return { phase: st.phase, turn: st.turn, pt: +st.phaseTime.toFixed(2), think: st.cpuThinking, scores: st.tanks.map(t => t.score), tanks: st.tanks.map(t => [Math.round(t.x), +t.y.toFixed(1), t.airborne]), log: window.__log.slice(-8) }; });
console.log(JSON.stringify(st), 'errors', errs.length, errs.slice(0, 3));
await browser.close();
