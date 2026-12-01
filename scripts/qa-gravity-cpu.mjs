#!/usr/bin/env node
// QA: CPU vs CPU Gravity Well games (sim fast-forwarded via __cc.skip). Per player: shots, body impacts
// (which weapons), out-of-bounds, fizzles, damage dealt; per game: sim seconds and whether matchOver arrived.
// node scripts/qa-gravity-cpu.mjs [--games 8] [--diff hard,normal] [--seed0 100]
import { chromium } from 'playwright';
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const G = Number(opt('games', 8)), seed0 = Number(opt('seed0', 100));
const [d0, d1] = opt('diff', 'hard,normal').split(',');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
page.on('pageerror', e => console.log('PAGEERROR', e.message));
await page.goto(`http://127.0.0.1:5180/?play=duel&mode=gravity&biome=nebula&seed=1&mute=1&quality=low&nopost=1`);
await page.waitForTimeout(2000);
const tot = { body: [0, 0], oob: [0, 0], fizzle: [0, 0], shots: [0, 0], dmgToOpp: [0, 0], selfDmg: [0, 0], bodyW: {} };
for (let i = 0; i < G; i++) {
  const seed = seed0 + i;
  const r = await page.evaluate(async ([seed, d0, d1]) => {
    const cc = window.__cc;
    cc.setTimeScale(0);
    cc.start({ mode: 'gravity', biome: seed % 2 ? 'nebula' : 'galaxy', seed, crates: true,
      players: [{ name: 'A', kind: 'cpu', difficulty: d0 }, { name: 'B', kind: 'cpu', difficulty: d1 }] });
    const g = cc.game;
    const s = { body: [0, 0], oob: [0, 0], fizzle: [0, 0], shots: [0, 0], dmgToOpp: [0, 0], selfDmg: [0, 0], bodyW: [], types: {}, firstBodyTurn: null, maxFlight: 0 };
    let shooter = 0, weapon = '', turn = 0, flightT = 0;
    const off = g.events.on(e => {
      s.types[e.type] = (s.types[e.type] || 0) + 1;
      if (e.type === 'fire') { shooter = g.state.activePlayer; weapon = g.state.tanks[shooter].weapon; s.shots[shooter]++; turn++; }
      if (e.type === 'bodyImpact') { s.body[shooter]++; s.bodyW.push(`${shooter}:${weapon}@${turn}`); }
      if (e.type === 'outOfBounds') s.oob[shooter]++;
      if (e.type === 'fizzle' || e.type === 'expire') s.fizzle[shooter]++;
      if (e.type === 'damage') { const victim = e.player ?? e.tank ?? e.target; if (victim === shooter) s.selfDmg[shooter] += e.amount ?? 0; else s.dmgToOpp[shooter] += e.amount ?? 0; }
    });
    let t = 0;
    while (g.state.phase !== 'matchOver' && t < 3600) {
      cc.skip(0.5); t += 0.5;
      if (g.state.phase === 'flight') { flightT += 0.5; s.maxFlight = Math.max(s.maxFlight, flightT); } else flightT = 0;
    }
    off?.();
    return { seed, t, over: g.state.phase === 'matchOver', scores: g.state.tanks.map(x => x.score), bodies: g.state.bodies.map(b => b.kind).join(','), ...s };
  }, [seed, d0, d1]);
  console.log(JSON.stringify({ seed: r.seed, over: r.over, simSec: r.t, scores: r.scores, bodies: r.bodies, shots: r.shots, body: r.body, oob: r.oob, fizzle: r.fizzle, maxFlight: r.maxFlight, bodyW: r.bodyW.join(' ') }));
  if (i === 0) console.log('event types:', JSON.stringify(r.types));
  for (const k of ['body', 'oob', 'fizzle', 'shots']) for (const p of [0, 1]) tot[k][p] += r[k][p];
}
console.log('TOTAL', JSON.stringify(tot));
await browser.close();
