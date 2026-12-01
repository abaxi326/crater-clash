#!/usr/bin/env node
/**
 * Attract-mode check (headless Chrome): opens ?play=attract fast-forwarded and watches CPU-vs-CPU games chain.
 * Attract alternates classic and Gravity Well games (no matchOver in attract: a game counts as finished when
 * the next one starts); every finished game must have used all ammo, with scores equal to the damage dealt
 * plus skill bonus points; classic games must have no bodies; gravity games are interspace: a space biome,
 * a floorless islands battlefield, tanks at different heights, 3-5 bodies (Galactic Core exactly one black
 * hole, Nebula Drift none), no crates and no falls. Skill shots and near misses are checked per shot (fire to
 * fire): each skillShot right after a rival damage caused by that player (never a fall); at most one nearMiss
 * per shot, by the shooter, 0 < distance <= NEAR_MISS_DISTANCE, never on a shot that damaged the rival; and
 * stats.bestShot.points = the best per-shot bonus total.
 * Deal: every attract game deals 10 weapons (state.arsenal, the same set for both CPUs), lasts 2 x 10 turns
 * (plus crate bonus shots) and each CPU fires every dealt weapon; Classic games get a random layout
 * (state.layout), Gravity Well none; wind follows Settings (default off: calm every turn).
 * Screenshots each game mid-way (attract-<n>-<mode>.png).
 *
 *   node scripts/attract-check.mjs [--games 2] [--speed 10] [--out shots/attract] [--size 1600x900]
 *
 * Exit code 2 on console errors or failed checks.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const games = Number(opt('games', '2'));
const speed = Number(opt('speed', '10'));
const outDir = resolve(opt('out', 'shots/attract'));
const [vw, vh] = opt('size', '1600x900').split('x').map(Number);
const base = opt('base', 'http://127.0.0.1:5180');
const extra = opt('query', '');
mkdirSync(outDir, { recursive: true });

const errors = [];
const fails = [];
const check = (ok, msg) => { if (!ok) { fails.push(msg); console.log('  FAIL', msg); } };

const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: vw, height: vh } });
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e.stack || e.message)));

try {
  await page.goto(`${base}/?play=attract&mute=1&seed=5${extra}`, { waitUntil: 'load', timeout: 120000 }); // generous: a busy machine
  await page.waitForFunction(() => window.__cc?.game?.state?.phase, null, { timeout: 30000 });
  await page.evaluate(async () => {
    const { NEAR_MISS_DISTANCE } = await import('/src/core/constants.ts');
    const g = window.__cc.game;
    const cur = () => window.__att.games[window.__att.games.length - 1];
    const startGame = () => {
      const st = g.state;
      window.__att.games.push({ mode: st.config.mode, biome: st.biome, bodies: (st.bodies ?? []).length,
        holes: (st.bodies ?? []).filter(b => b.kind === 'blackHole').length, dmg: [0, 0], turns: 0, over: null,
        bodyImpact: 0, slingshot: 0, shot: false, skill: 0, crates: 0, falls: 0, bad: [], shotBest: [0, 0], cur: null,
        prev: null, nearMiss: 0,
        floor: st.terrain.floor, gap: Math.abs(st.tanks[0].y - st.tanks[1].y) | 0,
        arsenal: [...st.arsenal], cfgArsenal: st.config.arsenal, wind: st.config.wind ?? 'off', layout: st.layout,
        winds: [], fired: [[], []], fires: 0 });
    };
    window.__att = { games: [] };
    startGame();
    /** Ends the current shot record of game c (fire to fire): near-miss rules and the per-shot bonus. */
    const endShot = c => {
      const s = c.cur;
      if (!s) return;
      if (s.nearMiss > 1) c.bad.push(`${s.nearMiss} near misses in one shot`);
      if (s.nearMiss && s.hitRival) c.bad.push(`near miss on a shot that damaged the rival (p${s.player} ${s.weapon})`);
      c.shotBest[s.player] = Math.max(c.shotBest[s.player], s.bonus);
      c.cur = null;
    };
    g.events.on(e => {
      if (e.type === 'roundStart') {
        const prev = cur();
        if (prev && prev.turns > 0) {
          endShot(prev);
          prev.over = { scores: prev.scores, ammo: prev.ammo, best: prev.best };
        }
        startGame();
      }
      const c = cur();
      if (e.type === 'fire') { c.fired[e.player].push(e.weapon); c.fires++; }
      if (e.type === 'turnStart') c.winds.push(e.wind);
      if (e.type === 'fire') { endShot(c); c.cur = { player: e.player, weapon: e.weapon, hitRival: false, bonus: 0, nearMiss: 0 }; }
      if (e.type === 'damage') {
        c.dmg[e.scorer] += e.amount;
        if (c.cur && e.by === c.cur.player && e.target !== c.cur.player) c.cur.hitRival = true;
      }
      if (e.type === 'skillShot') {
        c.dmg[e.player] += e.points; c.skill += e.points;
        const d = c.prev;
        if (!(d && d.type === 'damage' && d.by === e.player && d.target === 1 - e.player && d.weapon !== 'fall' &&
          e.points === Math.round(d.amount * e.bonus))) c.bad.push(`skillShot +${e.points} not right after its rival damage`);
        if (c.cur && c.cur.player === e.player) c.cur.bonus += e.points; else c.bad.push('skillShot outside its shot');
      }
      if (e.type === 'nearMiss') {
        c.nearMiss++;
        if (!c.cur || c.cur.player !== e.player) c.bad.push(`near miss by p${e.player} outside its shot`);
        else c.cur.nearMiss++;
        if (!(e.distance > 0 && e.distance <= NEAR_MISS_DISTANCE)) c.bad.push(`near miss distance ${e.distance}`);
      }
      c.prev = e;
      if (e.type === 'crate') c.crates++;
      if (e.type === 'tankLanded' && !e.intro && (e.fallDistance > 2 || e.damage > 0)) c.falls++;
      // The intro landing settles the tanks: measure the asteroid height gap once they stand on their pads.
      if (e.type === 'turnStart' && c.turns === 0) c.gap = Math.abs(g.state.tanks[0].y - g.state.tanks[1].y) | 0;
      if (e.type === 'turnStart') c.turns++;
      if (e.type === 'bodyImpact') c.bodyImpact++;
      if (e.type === 'slingshot') c.slingshot++;
      if (e.type === 'matchOver') c.matchOver = true;
      if (e.type === 'matchStart') return; // the state already belongs to the next game
      c.scores = g.state.tanks.map(t => t.score);
      c.best = g.state.tanks.map(t => t.stats.bestShot?.points ?? 0);
      c.ammo = g.state.tanks.map(t => Object.values(t.ammo).reduce((x, y) => x + y, 0));
    });
  });
  // The first game may already have emitted its roundStart before we hooked in; dedupe below.
  await page.evaluate(s => window.__cc.setTimeScale(s), speed);
  const shotsTaken = new Set();
  const t0 = Date.now();
  for (;;) {
    const a = await page.evaluate(() => window.__att.games.map(g => ({ ...g })));
    const done = a.filter(g => g.over).length;
    const curIdx = a.length - 1, c = a[curIdx];
    if (c && c.turns >= 7 && !shotsTaken.has(curIdx)) {
      shotsTaken.add(curIdx);
      await page.evaluate(() => window.__cc.setTimeScale(1));
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${outDir}/attract-${curIdx}-${c.mode}.png` });
      console.log('  shot', `attract-${curIdx}-${c.mode}.png`);
      await page.evaluate(s => window.__cc.setTimeScale(s), speed);
    }
    if (done >= games) break;
    if (Date.now() - t0 > 540000) { check(false, 'timeout waiting for attract games'); break; }
    await page.waitForTimeout(500);
  }
  const all = await page.evaluate(() => window.__att.games);
  // Drop an empty duplicate entry (hooked before the first roundStart).
  const list = all.filter((g, i) => !(i === 0 && all.length > 1 && g.turns === 0 && !g.over));
  console.log(JSON.stringify(list.map(({ prev, cur, fired, winds, ...g }) => g), null, 1));
  const finished = list.filter(g => g.over);
  check(finished.length >= games, `only ${finished.length} attract games finished`);
  for (const [i, g] of finished.entries()) {
    check(JSON.stringify(g.dmg) === JSON.stringify(g.over.scores), `game ${i}: damage ${g.dmg} vs scores ${g.over.scores}`);
    check(g.over.ammo.every(n => n === 0), `game ${i}: ended with ammo left ${g.over.ammo}`);
    check(g.bad.length === 0, `game ${i}: ${g.bad.join('; ')}`);
    check(JSON.stringify(g.over.best) === JSON.stringify(g.shotBest), `game ${i}: bestShot ${g.over.best} vs best per-shot bonus ${g.shotBest}`);
    if (g.mode === 'gravity') {
      check(['nebula', 'galaxy'].includes(g.biome), `game ${i}: gravity biome ${g.biome}`);
      check(g.bodies >= 3 && g.bodies <= 5 && g.holes === (g.biome === 'galaxy' ? 1 : 0), `game ${i}: ${g.bodies} bodies, ${g.holes} black holes on ${g.biome}`);
      check(g.floor === false && g.gap >= 150, `game ${i}: interspace floor=${g.floor} height gap ${g.gap}`);
      check(g.crates === 0 && g.falls === 0, `game ${i}: ${g.crates} crate events, ${g.falls} falls`);
    } else {
      check(!['nebula', 'galaxy'].includes(g.biome) && g.bodies === 0, `game ${i}: classic on ${g.biome} with ${g.bodies} bodies`);
      check(g.bodyImpact + g.slingshot === 0, `game ${i}: classic game emitted body events`);
    }
    check(g.cfgArsenal === 10 && g.arsenal.length === 10 && new Set(g.arsenal).size === 10, `game ${i}: deal ${g.cfgArsenal} -> ${g.arsenal}`);
    check(g.turns >= 20 && g.fires >= 20, `game ${i}: ${g.turns} turns, ${g.fires} shots for a 10-weapon deal`);
    for (const p of [0, 1]) {
      const missing = g.arsenal.filter(w => !g.fired[p].includes(w));
      check(missing.length === 0, `game ${i}: p${p} never fired ${missing}`);
    }
    if (g.mode === 'gravity' || g.wind === 'off') check(g.winds.every(w => w === 0), `game ${i}: wind ${g.wind} blew ${g.winds}`);
    check(g.mode === 'gravity' ? g.layout === null : typeof g.layout === 'string', `game ${i}: layout ${g.layout} in ${g.mode}`);
    if (i > 0) check(g.mode !== finished[i - 1].mode, `game ${i}: mode did not alternate (${finished[i - 1].mode} -> ${g.mode})`);
  }
} catch (err) {
  errors.push(`harness: ${err.stack || err.message}`);
  await page.screenshot({ path: `${outDir}/99-error.png` }).catch(() => undefined);
} finally {
  await browser.close();
}
for (const e of errors) console.log('ERROR', e);
console.log(`[attract-check] ${fails.length} failed checks, ${errors.length} errors; shots in ${outDir}`);
if (fails.length || errors.length) process.exit(2);
