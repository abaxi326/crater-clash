// QA: duel flow — spent weapon refusal via game API, pause/resume, fast-forward to the end, rematch.
import { chromium } from 'playwright';
const out = 'shots/qa-gameplay';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto('http://127.0.0.1:5180/?play=duel&biome=verdant&seed=77&mute=1', { waitUntil: 'load' });
await page.waitForFunction(() => window.__cc?.game?.canControl(), null, { timeout: 30000 });
const ev = () => page.evaluate(() => window.__ev);
await page.evaluate(() => { window.__ev = []; window.__cc.game.events.on(e => window.__ev.push(e.type === 'turnStart' ? `turnStart:${e.player}` : e.type === 'matchOver' ? `matchOver:${e.winner}:${e.scores}` : e.type)); });
const r = {};
// Player 0 fires ember off the left edge; then player 1 fires; then P0 tries ember again.
r.fire0 = await page.evaluate(() => window.__cc.fire(180, 100, 'ember'));
await page.waitForFunction(() => window.__cc.game.canControl() && window.__cc.game.state.activePlayer === 1, null, { timeout: 30000 });
r.fire1 = await page.evaluate(() => window.__cc.fire(0, 100, 'ember'));
await page.waitForFunction(() => window.__cc.game.canControl() && window.__cc.game.state.activePlayer === 0, null, { timeout: 30000 });
r.selectSpent = await page.evaluate(() => { const g = window.__cc.game; g.selectWeapon('ember'); return g.state.tanks[0].weapon; });
r.cycle = await page.evaluate(() => { const g = window.__cc.game; const seen = []; for (let i = 0; i < 20; i++) { g.cycleWeapon(1); seen.push(g.state.tanks[0].weapon); } return seen.includes('ember'); });
// Pause / resume with Escape.
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
r.paused = await page.evaluate(() => ({ paused: window.__cc.game.state.paused, menu: window.__cc.menus.current(), canControl: window.__cc.game.canControl() }));
await page.screenshot({ path: `${out}/flow-paused.png` });
const pt0 = await page.evaluate(() => window.__cc.game.state.phaseTime);
await page.waitForTimeout(600);
r.frozen = (await page.evaluate(() => window.__cc.game.state.phaseTime)) === pt0;
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
r.resumed = await page.evaluate(() => ({ paused: window.__cc.game.state.paused, menu: window.__cc.menus.current(), canControl: window.__cc.game.canControl() }));
// Fast-forward: leave each player one shot (QA state edit) and fire them harmlessly.
await page.evaluate(() => { for (const t of window.__cc.game.state.tanks) for (const k of Object.keys(t.ammo)) t.ammo[k] = k === 'trident' ? 1 : 0; });
r.fire2 = await page.evaluate(() => window.__cc.fire(180, 100, 'trident'));
await page.waitForFunction(() => window.__cc.game.canControl() && window.__cc.game.state.activePlayer === 1, null, { timeout: 30000 });
r.turnLabel = await page.evaluate(() => document.querySelector('.cc-top__txt')?.textContent);
r.fire3 = await page.evaluate(() => window.__cc.fire(0, 100, 'trident'));
await page.waitForFunction(() => window.__cc.menus.current() === 'matchOver', null, { timeout: 30000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/flow-results.png` });
r.results = await page.evaluate(() => document.querySelector('.cc-menu, [class*="result"], [class*="over"]')?.textContent?.replace(/\s+/g, ' ').slice(0, 200));
// Rematch.
const btn = page.getByText('Rematch', { exact: false }).first();
await btn.click();
await page.waitForTimeout(800);
r.afterRematch = await page.evaluate(() => { const st = window.__cc.game.state; return { phase: st.phase, menu: window.__cc.menus.current(), scores: st.tanks.map(t => t.score), shots: st.tanks.map(t => Object.values(t.ammo).reduce((a, b) => a + b, 0)), seed: st.seed, biome: st.biome, players: st.config.players.map(p => p.kind) }; });
await page.waitForFunction(() => window.__cc.game.canControl(), null, { timeout: 30000 });
await page.waitForTimeout(500);
r.turnLabel2 = await page.evaluate(() => document.querySelector('.cc-top__txt')?.textContent);
r.cards2 = await page.evaluate(() => [...document.querySelectorAll('.cc-score__num')].map(e => e.textContent));
await page.screenshot({ path: `${out}/flow-rematch.png` });
r.events = (await ev()).filter(x => !['dirtFall', 'explosion', 'outOfBounds', 'split', 'weaponSelect', 'drive', 'fizzle'].includes(x)).join(' ');
console.log(JSON.stringify(r, null, 1), '\nerrors', errs);
await browser.close();
