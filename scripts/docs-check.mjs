#!/usr/bin/env node
/**
 * Learning-portal checker (headless Chrome). Renders every Mermaid diagram and reports problems.
 *
 *   node scripts/docs-check.mjs [--url http://127.0.0.1:5180/docs/] [--out shots/docs] [--size 1440x900]
 *                               [--no-shots] [--tall 1400]
 *
 * Reports: sections, figures, rendered diagrams, failed diagrams (section + error), very tall diagrams,
 * broken in-page anchors, duplicate ids, lab states, phone-width (390x844) horizontal overflow, and console
 * or page errors. Saves one viewport screenshot per section (and a phone shot) unless --no-shots.
 * Exit code 2 on failed diagrams, broken anchors, duplicate ids, lab errors, overflow or console/page errors.
 * Pass full URLs (Git Bash rewrites a bare /docs/ argument into a Windows path).
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const url = opt('url', 'http://127.0.0.1:5180/docs/');
const out = resolve(opt('out', 'shots/docs'));
const [vw, vh] = opt('size', '1440x900').split('x').map(Number);
const tallLimit = Number(opt('tall', '1400'));
const shots = !argv.includes('--no-shots');
if (shots) mkdirSync(out, { recursive: true });

const problems = [];
const consoleErrors = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: vw, height: vh } });
  page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) consoleErrors.push(m.text()); });
  page.on('pageerror', e => consoleErrors.push(`pageerror: ${e.message}`));
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => document.querySelectorAll('main section[id]').length > 0, null, { timeout: 30000 });

  // The portal renders every pending diagram before printing; use that hook to render them all now.
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  const t0 = Date.now();
  let pending = Infinity;
  while (Date.now() - t0 < 180000) {
    pending = await page.evaluate(() => document.querySelectorAll('pre.mermaid').length);
    if (pending === 0) break;
    await page.waitForTimeout(500);
  }
  if (pending > 0) problems.push(`${pending} diagram(s) never finished rendering`);

  const report = await page.evaluate((tall) => {
    const sectionOf = el => el.closest('section[id]')?.id ?? '?';
    const ids = new Map();
    // Ids inside rendered Mermaid SVGs are internal to each diagram; only page-level ids must be unique.
    for (const el of document.querySelectorAll('[id]')) if (!el.closest('.diagram, svg')) ids.set(el.id, (ids.get(el.id) ?? 0) + 1);
    const anchors = [...document.querySelectorAll('a[href^="#"]')]
      .map(a => a.getAttribute('href').slice(1)).filter(h => h && !document.getElementById(decodeURIComponent(h)));
    return {
      sections: [...document.querySelectorAll('main section[id]')].map(s => s.id),
      figures: document.querySelectorAll('main figure').length,
      rendered: document.querySelectorAll('.diagram svg').length,
      failed: [...document.querySelectorAll('.diagram-error')].map(e => ({ section: sectionOf(e), error: e.querySelector('.diagram-error-head')?.textContent?.slice(0, 200) })),
      tall: [...document.querySelectorAll('.diagram svg')].map(svg => ({ svg, h: svg.getBoundingClientRect().height }))
        .filter(x => x.h > tall)
        .map(x => ({ section: sectionOf(x.svg), height: Math.round(x.h), caption: x.svg.closest('figure')?.querySelector('figcaption')?.textContent?.trim().slice(0, 80) ?? '' })),
      brokenAnchors: [...new Set(anchors)],
      duplicateIds: [...ids.entries()].filter(([, n]) => n > 1).map(([id]) => id),
      labs: [...document.querySelectorAll('.lab[data-lab]')].map(l => ({ name: l.dataset.lab, section: sectionOf(l) })),
    };
  }, tallLimit);

  // Bring every lab into view so it mounts, then read its state.
  for (let i = 0; i < report.labs.length; i++) {
    await page.evaluate(i => document.querySelectorAll('.lab[data-lab]')[i]?.scrollIntoView({ block: 'center' }), i);
    await page.waitForTimeout(2500);
    report.labs[i].state = await page.evaluate(i => document.querySelectorAll('.lab[data-lab]')[i]?.dataset.state ?? 'unknown', i);
  }

  if (shots) {
    for (const id of report.sections) {
      await page.evaluate(id => document.getElementById(id)?.scrollIntoView({ block: 'start' }), id);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${out}/${id}.png` });
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(800);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (shots) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${out}/_phone.png` });
  }

  for (const f of report.failed) problems.push(`diagram failed in #${f.section}: ${f.error}`);
  for (const a of report.brokenAnchors) problems.push(`broken anchor #${a}`);
  for (const d of report.duplicateIds) problems.push(`duplicate id ${d}`);
  for (const l of report.labs) if (l.state !== 'ready') problems.push(`lab '${l.name}' in #${l.section} is ${l.state}`);
  if (overflow > 1) problems.push(`phone width overflows by ${overflow}px`);
  for (const e of consoleErrors) problems.push(`console: ${e.slice(0, 200)}`);

  console.log(JSON.stringify({
    url, sections: report.sections.length, figures: report.figures, renderedDiagrams: report.rendered,
    failedDiagrams: report.failed.length, labs: report.labs, tallDiagrams: report.tall, brokenAnchors: report.brokenAnchors.length,
    duplicateIds: report.duplicateIds.length, phoneOverflowPx: overflow, consoleErrors: consoleErrors.length,
    screenshots: shots ? out : null,
  }, null, 1));
  if (report.tall.length) console.log(`[warn] ${report.tall.length} diagram(s) taller than ${tallLimit}px`);
} finally {
  await browser.close();
}
if (problems.length) { console.log('[problems]\n - ' + problems.join('\n - ')); process.exit(2); }
console.log('[ok] all diagrams rendered, no problems found');
