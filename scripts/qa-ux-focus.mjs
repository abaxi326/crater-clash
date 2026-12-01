// QA helper: press a key sequence and log focused element + whether it is visually covered.
import { chromium } from 'playwright';
const [url, size, keysJson, pre] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: w, height: h } });
p.on('pageerror', e => console.log('[pageerror]', e.message));
await p.goto('http://127.0.0.1:5180/' + url); await p.waitForTimeout(2000);
for (const k of JSON.parse(pre || '[]')) { await p.keyboard.press(k); await p.waitForTimeout(700); }
for (const k of JSON.parse(keysJson)) {
  await p.keyboard.press(k); await p.waitForTimeout(350);
  console.log(k, await p.evaluate(() => {
    const a = document.activeElement; if (!a || a === document.body) return 'BODY';
    const r = a.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const covered = top && !a.contains(top) && top !== a;
    return `${a.tagName}.${(a.className || '').toString().slice(0, 40)} "${(a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 30)}" y=${r.top | 0}-${r.bottom | 0}${covered ? ' COVERED by ' + top.className : ''} outline=${getComputedStyle(a).outlineStyle}/${getComputedStyle(a).boxShadow.slice(0, 20)}`;
  }));
}
await b.close();
