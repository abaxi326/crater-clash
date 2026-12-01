// QA helper: change settings through the UI, reload, verify persistence; screenshot settings at a size.
import { chromium } from 'playwright';
const [size = '1366x768'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: w, height: h } });
p.on('pageerror', e => console.log('[pageerror]', e.message));
await p.goto('http://127.0.0.1:5180/'); await p.waitForTimeout(2000);
await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForTimeout(2000);
await p.locator('button:visible', { hasText: 'Settings' }).first().click(); await p.waitForTimeout(800);
await p.screenshot({ path: `shots/qa-ux/settings-${size}.png` });
const tog = async label => { const t = p.locator('.mn-settings button[role="switch"]:visible, .mn-settings .mn-switch:visible').filter({ hasText: label }); console.log(label, 'count', await t.count()); };
const rowsInfo = await p.evaluate(() => [...document.querySelectorAll('.mn-settings button, .mn-settings input')].filter(e => e.getClientRects().length).map(e => `${e.tagName}:${e.getAttribute('role') || e.type}:${e.getAttribute('aria-label') || e.textContent.trim()}:${e.getAttribute('aria-checked') ?? e.getAttribute('aria-pressed') ?? e.value}`));
console.log(rowsInfo.join('\n'));
// Change: quality Low, reduced motion on, aim guide Full, name, music slider via keyboard
await p.locator('.mn-settings button:visible', { hasText: /^Low$/ }).click();
await p.locator('.mn-settings button:visible', { hasText: /^Full$/ }).click();
await p.locator('.mn-settings [aria-label="Reduced motion"]').click();
const name = p.locator('.mn-settings input[type=text]'); await name.fill('Tester'); await name.press('Enter');
const music = p.locator('.mn-settings input[aria-label="Music"]'); if (await music.count()) { await music.focus(); for (let i = 0; i < 5; i++) await music.press('ArrowLeft'); }
await p.waitForTimeout(300);
console.log('stored', await p.evaluate(() => localStorage.getItem('crater-clash:settings:v1')));
await p.reload(); await p.waitForTimeout(2000);
await p.locator('button:visible', { hasText: 'Settings' }).first().click(); await p.waitForTimeout(800);
console.log('after reload', (await p.evaluate(() => [...document.querySelectorAll('.mn-settings button, .mn-settings input')].filter(e => e.getClientRects().length).map(e => `${e.getAttribute('aria-label') || e.textContent.trim()}=${e.getAttribute('aria-checked') ?? e.getAttribute('aria-pressed') ?? e.value}`))).join(' | '));
console.log('html.reduced-motion', await p.evaluate(() => document.documentElement.classList.contains('reduced-motion')));
await b.close();
