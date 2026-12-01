// QA helper: play a full score-mode game quickly (human fires each weapon with simple aims), capture UI states.
// node scripts/qa-ux-game.mjs <WxH> <tag> [biome] [crates 0|1]
import { chromium } from 'playwright';
const [size = '1366x768', tag = 'g', biome = 'verdant', crates = '1'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const out = n => `shots/qa-ux/${tag}-${n}.png`;
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: w, height: h } });
p.on('pageerror', e => console.log('[pageerror]', e.message));
p.on('console', m => { if (m.type() === 'error') console.log('[console.error]', m.text()); });
await p.goto(`http://127.0.0.1:5180/?play=cpu&biome=${biome}&seed=7&mute=1`);
await p.waitForFunction(() => window.__cc?.game?.canControl(), null, { timeout: 30000 });
if (crates === '0') await p.evaluate(() => { /* crates stay as configured by URL defaults */ });
await p.evaluate(() => {
  window.__qa = { ev: [] };
  __cc.game.events.on(e => { if (['turnStart', 'crate', 'turnSkip', 'lastShot', 'matchOver'].includes(e.type)) window.__qa.ev.push({ t: e.type, ph: e.phase, by: e.by, turn: e.turn, total: e.totalTurns ?? e.turns }); });
  __cc.setTimeScale(5);
});
const ORDER = ['ember', 'thunderhead', 'trident', 'starfall', 'skipper', 'ricochet', 'burrower', 'seeker', 'magma', 'tesla', 'singularity', 'sunbeam', 'earthmaker', 'faultline', 'fireworks', 'aegis', 'blink'];
let humanShots = 0, shotCpu = false, shotPicker = false;
for (let guard = 0; guard < 4000; guard++) {
  const s = await p.evaluate(() => { const g = __cc.game, st = g.state; return { ph: st.phase, ap: st.activePlayer, ctl: g.canControl(), ammo: st.tanks[0].ammo, over: st.phase === 'matchOver' }; });
  if (s.over) break;
  if (s.ph === 'aiming' && s.ap === 1 && !shotCpu) {
    shotCpu = true;
    await p.evaluate(() => __cc.setTimeScale(1)); await p.waitForTimeout(500);
    await p.screenshot({ path: out('cputurn') });
    console.log('cpu-turn dock', await p.evaluate(() => ({ disabled: [...document.querySelectorAll('.cc-dock button')].filter(x => x.disabled).length, total: document.querySelectorAll('.cc-dock button').length, status: document.querySelector('.cc-dock__status')?.textContent })));
    await p.keyboard.press('Tab'); await p.waitForTimeout(200);
    console.log('tab during cpu -> picker open?', await p.evaluate(() => __cc.hud.isWeaponPickerOpen()));
    await p.evaluate(() => __cc.setTimeScale(5));
  }
  if (s.ctl && s.ap === 0) {
    if (humanShots === 6 && !shotPicker) {
      shotPicker = true;
      await p.keyboard.press('Tab'); await p.waitForTimeout(500);
      await p.screenshot({ path: out('picker-mid') });
      // try to select a used weapon by click
      const r = await p.evaluate(() => { const c = document.querySelector('.cc-wcard.is-empty'); if (!c) return null; const q = c.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2, c.dataset.id]; });
      if (r) { await p.mouse.click(r[0], r[1]); await p.waitForTimeout(200); console.log('click used', r[2], '-> weapon', await p.evaluate(() => __cc.game.state.tanks[0].weapon), 'open', await p.evaluate(() => __cc.hud.isWeaponPickerOpen())); }
      await p.keyboard.press('Escape'); await p.waitForTimeout(200);
      // E/Q cycle should skip used
      const seen = [];
      for (let i = 0; i < 20; i++) { await p.keyboard.press('KeyE'); seen.push(await p.evaluate(() => { const t = __cc.game.state.tanks[0]; return t.weapon + (t.ammo[t.weapon] > 0 ? '' : '(USED)'); })); }
      console.log('cycle E:', seen.join(' '));
    }
    const wpn = ORDER.find(id => s.ammo[id] > 0);
    if (wpn) { await p.evaluate(w => __cc.fire(62, 68, w), wpn); humanShots++; }
  }
  await p.waitForTimeout(120);
}
await p.evaluate(() => __cc.setTimeScale(1));
await p.waitForTimeout(3500);
await p.screenshot({ path: out('results') });
console.log('events', JSON.stringify(await p.evaluate(() => window.__qa.ev.filter(e => e.t !== 'turnStart' || false))));
console.log('final', await p.evaluate(() => ({ s: __cc.game.state.tanks.map(t => t.score), menu: __cc.menus.current(), focus: document.activeElement?.textContent?.trim().slice(0, 30) })));
await b.close();
