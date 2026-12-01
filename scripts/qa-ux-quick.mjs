// QA helper: shortened game (each tank keeps only the given weapons) to reach results quickly.
// node scripts/qa-ux-quick.mjs <WxH> <tag> <stepsJson> [query]
import { chromium } from 'playwright';
const [size = '1366x768', tag = 'q', stepsJson = '[]', query = 'play=cpu&biome=verdant&seed=7'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: /touch/.test(query) });
const p = await ctx.newPage();
p.on('pageerror', e => console.log('[pageerror]', e.message));
p.on('console', m => { if (m.type() === 'error') console.log('[console.error]', m.text()); });
await p.goto(`http://127.0.0.1:5180/?${query}&mute=1`);
await p.waitForFunction(() => window.__cc?.game?.canControl(), null, { timeout: 30000 });
const helpers = `
window.__q = {
  trim(keep = ['ember']) { for (const t of __cc.game.state.tanks) for (const k of Object.keys(t.ammo)) t.ammo[k] = keep.includes(k) ? 1 : 0; },
  async playOut(angle = 60, power = 70) {
    for (let i = 0; i < 2000; i++) {
      const st = __cc.game.state;
      if (st.phase === 'matchOver') return 'over';
      if (st.phase === 'aiming' && !st.paused) { const t = st.tanks[st.activePlayer]; const wpn = Object.keys(t.ammo).find(k => t.ammo[k] > 0); if (wpn) __cc.fire(st.activePlayer ? 180 - angle : angle, power, wpn); }
      await new Promise(r => setTimeout(r, 100));
    }
    return 'timeout';
  },
};`;
await p.evaluate(helpers);
let i = 0;
for (const s of JSON.parse(stepsJson)) {
  i++;
  if (s.eval) { const r = await p.evaluate(s.eval); if (r !== undefined) console.log(`[${i}]`, JSON.stringify(r)); }
  if (s.key) await p.keyboard.press(s.key);
  if (s.click) await p.mouse.click(s.click[0], s.click[1]);
  if (s.tap) await p.touchscreen.tap(s.tap[0], s.tap[1]);
  if (s.clickText) { const loc = p.locator('button:visible', { hasText: s.clickText }).first(); await loc.click(); }
  if (s.reload) { await p.reload(); await p.waitForTimeout(2500); await p.evaluate(helpers); }
  if (s.wait) await p.waitForTimeout(s.wait);
  if (s.shot) await p.screenshot({ path: `shots/qa-ux/${tag}-${s.shot}.png` });
}
await b.close();
