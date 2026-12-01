#!/usr/bin/env node
/**
 * QA perf harness: node scripts/qa-perf-run.mjs <url> --scenario <file.mjs> [--size WxH] [--out dir]
 * The scenario module exports `default async function(ctx)` with ctx = { page, measure(ms, label),
 * shot(name), log, sleep }. measure() records rAF frame times (avg fps, p50/p95/p99, worst, >33ms, >50ms).
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const opt = { url: '', scenario: '', size: '1920x1080', out: 'shots/qa-perf', headed: false };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--scenario') opt.scenario = argv[++i];
  else if (a === '--size') opt.size = argv[++i];
  else if (a === '--out') opt.out = argv[++i];
  else if (a === '--headed') opt.headed = true;
  else if (!opt.url) opt.url = a;
}
const url = /^https?:/.test(opt.url) ? opt.url : 'http://127.0.0.1:5180/' + opt.url.replace(/^\//, '');
const [vw, vh] = opt.size.split('x').map(Number);
mkdirSync(opt.out, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome', headless: !opt.headed,
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'],
});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: vw, height: vh }, deviceScaleFactor: Number(process.env.QA_DPR || 1) });
  page.on('console', m => { if (m.type() === 'error') { errors.push(m.text()); console.log('[console.error]', m.text()); } });
  page.on('pageerror', e => { errors.push(e.message); console.log('[pageerror]', e.stack || e.message); });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const measure = async (ms, label = '') => {
    const r = await page.evaluate(ms => new Promise(done => {
      const dts = []; let last = performance.now(); const t0 = last;
      const tick = now => {
        dts.push(now - last); last = now;
        if (now - t0 < ms) requestAnimationFrame(tick);
        else {
          const s = dts.slice(1).sort((a, b) => a - b);
          const q = p => +(s[Math.min(s.length - 1, Math.floor(s.length * p))] || 0).toFixed(1);
          const st = window.__cc?.renderer?.stats?.();
          done({ fps: +(dts.length * 1000 / (now - t0)).toFixed(1), p50: q(0.5), p95: q(0.95), p99: q(0.99),
            worst: +(s[s.length - 1] || 0).toFixed(1), over33: s.filter(x => x > 33).length, over50: s.filter(x => x > 50).length,
            frames: s.length, quality: window.__cc?.renderer?.quality, particles: st?.particles, postFx: st?.postFx });
        }
      };
      requestAnimationFrame(tick);
    }), ms);
    console.log(`[measure] ${label} ${JSON.stringify(r)}`);
    return r;
  };
  const shot = async name => { const p = resolve(opt.out, name); await page.screenshot({ path: p }); console.log('[shot]', p); };
  const sleep = ms => page.waitForTimeout(ms);
  const mod = await import(pathToFileURL(resolve(opt.scenario)).href);
  await mod.default({ page, measure, shot, sleep, log: (...m) => console.log(...m) });
} finally {
  console.log(`[errors] ${errors.length}`);
  await browser.close();
}
