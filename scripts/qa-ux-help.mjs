// QA helper: How to Play from the main menu, Arsenal tab, at a given size.
import { chromium } from 'playwright';
const [size = '1366x768'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: w, height: h } });
p.on('pageerror', e => console.log('[pageerror]', e.message));
await p.goto('http://127.0.0.1:5180/'); await p.waitForTimeout(2000);
await p.locator('button:visible', { hasText: 'How to Play' }).first().click(); await p.waitForTimeout(800);
await p.screenshot({ path: `shots/qa-ux/help-${size}.png` });
await p.locator('button:visible', { hasText: 'Arsenal' }).first().click(); await p.waitForTimeout(800);
await p.screenshot({ path: `shots/qa-ux/help-arsenal-${size}.png` });
console.log(await p.evaluate(() => [...document.querySelectorAll('.mn-help *')].filter(e => e.children.length === 0 && e.getClientRects().length && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible').map(e => e.className + ':' + e.textContent.slice(0, 30))));
await b.close();
