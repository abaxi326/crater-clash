// QA helper: hold-repeat with mouse, touch drag-aim via CDP touch events, touch taps on HUD at a phone size.
import { chromium } from 'playwright';
const [size = '844x390'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
const p = await ctx.newPage();
p.on('pageerror', e => console.log('[pageerror]', e.message));
await p.goto('http://127.0.0.1:5180/?play=cpu&biome=frost&seed=3&mute=1');
await p.waitForFunction(() => window.__cc?.game?.canControl(), null, { timeout: 30000 });
const st = () => p.evaluate(() => { const t = __cc.game.state.tanks[0]; return `a=${t.angle} p=${t.power} x=${Math.round(t.x)} w=${t.weapon} phase=${__cc.game.state.phase}`; });
const rect = sel => p.evaluate(s => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, r.width, r.height]; }, sel);
console.log('start', await st());
const plus = await p.evaluate(() => { const e = document.querySelector('[aria-label="Angle left (←)"]'); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, r.width, r.height]; });
console.log('angle+ button size', plus.slice(2));
const sizes = await p.evaluate(() => [...document.querySelectorAll('.cc-dock button, .cc-hud button')].filter(e => e.getClientRects().length).map(e => { const r = e.getBoundingClientRect(); return `${e.getAttribute('aria-label')}:${Math.round(r.width)}x${Math.round(r.height)}`; }));
console.log('hit targets', sizes.join(', '));
const cdp = await ctx.newCDPSession(p);
const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
// touch hold on angle+ for 1s
await touch('touchStart', plus[0], plus[1]); await p.waitForTimeout(1000); await touch('touchEnd');
console.log('touch hold angle+ 1s', await st());
// touch drag on battlefield from tank towards upper right
const tank = await p.evaluate(() => { const t = __cc.game.state.tanks[0]; const c = __cc.renderer.worldToScreen ? __cc.renderer.worldToScreen(t.x, t.y - 30) : null; return c; });
console.log('tank screen', tank);
await touch('touchStart', 300, 150);
for (let i = 1; i <= 10; i++) { await touch('touchMove', 300 + i * 10, 150 - i * 5); await p.waitForTimeout(16); }
await touch('touchEnd');
await p.waitForTimeout(100);
console.log('after touch drag', await st());
// tap weapon button to open picker, tap a card
const wb = await rect('.cc-weapon__btn');
await touch('touchStart', wb[0], wb[1]); await touch('touchEnd'); await p.waitForTimeout(500);
console.log('picker open', await p.evaluate(() => __cc.hud.isWeaponPickerOpen()));
await p.screenshot({ path: `shots/qa-ux/touch-picker-${size}.png` });
const pk = await p.evaluate(() => { const c = document.querySelector('.cc-wcard[data-id="magma"]'); const r = c.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return [r.x + r.width / 2, r.y + r.height / 2, r.y, r.bottom, innerHeight, c.contains(top)]; });
console.log('magma card', pk);
await touch('touchStart', pk[0], pk[1]); await touch('touchEnd'); await p.waitForTimeout(400);
console.log('after tap magma', await st(), 'open', await p.evaluate(() => __cc.hud.isWeaponPickerOpen()));
const fb = await rect('.cc-fire');
await touch('touchStart', fb[0], fb[1]); await touch('touchEnd'); await p.waitForTimeout(300);
console.log('after tap fire', await st());
await b.close();
