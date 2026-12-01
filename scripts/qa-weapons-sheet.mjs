#!/usr/bin/env node
/**
 * QA: builds one contact sheet per weapon from playtest frames (<dir>/<weapon>-1..N.png).
 *   node scripts/qa-weapons-sheet.mjs <dir> [--cols 3] [--w 800] [--crop x,y,w,h]
 * Writes <dir>/sheet-<weapon>.png. --crop crops every frame (in source px) before tiling.
 */
import { chromium } from 'playwright';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const dir = resolve(argv[0]);
const opt = (n, f) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : f; };
const cols = Number(opt('cols', '3'));
const tileW = Number(opt('w', '800'));
const crop = opt('crop', '');
const only = opt('weapons', '');
const files = readdirSync(dir).filter(f => /^[a-z]+-\d+\.png$/.test(f));
const groups = {};
for (const f of files) { const [w, n] = f.replace('.png', '').split('-'); (groups[w] ??= []).push([Number(n), f]); }
const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const [w, list] of Object.entries(groups)) {
  if (only && !only.split(',').includes(w)) continue;
  list.sort((a, b) => a[0] - b[0]);
  const imgs = list.map(([, f]) => 'data:image/png;base64,' + readFileSync(`${dir}/${f}`).toString('base64'));
  const [cx, cy, cw, ch] = crop ? crop.split(',').map(Number) : [0, 0, 1600, 900];
  const scale = tileW / cw, tileH = Math.round(ch * scale);
  const rows = Math.ceil(imgs.length / cols);
  const page = await browser.newPage({ viewport: { width: cols * tileW, height: rows * tileH } });
  const html = `<body style="margin:0;display:grid;grid-template-columns:repeat(${cols},${tileW}px);background:#000">${imgs.map((src, i) =>
    `<div style="width:${tileW}px;height:${tileH}px;overflow:hidden;position:relative"><img src="${src}" style="position:absolute;left:${-cx * scale}px;top:${-cy * scale}px;width:${1600 * scale}px"><span style="position:absolute;left:4px;top:2px;color:#ff0;font:bold 18px sans-serif;text-shadow:0 0 3px #000">${w} ${i + 1}</span></div>`).join('')}</body>`;
  await page.setContent(html);
  await page.screenshot({ path: `${dir}/sheet-${w}.png` });
  await page.close();
}
await browser.close();
console.log('sheets written to', dir);
