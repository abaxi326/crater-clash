// QA: run a CPU-vs-CPU config in the browser until a condition, then screenshot.
// node scripts/qa-gameplay-browser.mjs <biome> <seed> <difficulty> <untilJs> <out.png> [extraWaitMs]
import { chromium } from 'playwright';
const [biome, seed, diff, until, out, extra] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto(`http://127.0.0.1:5180/?play=cpu&mute=1`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__cc?.game, null, { timeout: 30000 });
await page.evaluate(([b, s, d]) => {
  window.__cc.start({ players: [{ name: 'A', kind: 'cpu', difficulty: d }, { name: 'B', kind: 'cpu', difficulty: d }], biome: b, seed: Number(s), crates: true, attract: false });
  window.__log = [];
  window.__cc.game.events.on(e => { if (e.type === 'tankLanded' || e.type === 'turnStart') window.__log.push([e.type, window.__cc.game.state.turn, window.__cc.game.state.phase, e.player, Math.round(e.fallDistance ?? 0)]); });
  window.__cc.setTimeScale(6);
}, [biome, seed, diff]);
await page.waitForFunction(new Function(`const g = window.__cc.game, st = g.state; return ${until};`), null, { timeout: 400000, polling: 200 });
await page.evaluate(() => window.__cc.setTimeScale(1));
await page.waitForTimeout(Number(extra ?? 500));
await page.screenshot({ path: out });
const st = await page.evaluate(() => { const st = window.__cc.game.state; return { phase: st.phase, turn: st.turn, pt: st.phaseTime, think: st.cpuThinking, tanks: st.tanks.map(t => [Math.round(t.x), Math.round(t.y), t.airborne]), log: window.__log.slice(-12) }; });
console.log(JSON.stringify(st), 'errors', errs.length, errs.slice(0, 3));
await browser.close();
