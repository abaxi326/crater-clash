#!/usr/bin/env node
/**
 * QA (gameplay rules): headless CPU-vs-CPU full games through the real Game, checking the score-mode rules.
 *   node --experimental-strip-types --no-warnings scripts/qa-gameplay-sim.mjs [--games 6] [--diffs easy,normal,hard] [--crates 1]
 */
import { Game } from '../src/sim/game.ts';
import { BIOME_IDS, BIOMES } from '../src/core/biomes.ts';
import { shotsLeft } from '../src/core/rules.ts';
import { MAX_WIND, CRATES_PER_GAME, CRATE_CUTOFF_SHOTS, FUEL_PER_GAME } from '../src/core/constants.ts';
import { WEAPON_ORDER } from '../src/core/weapons.ts';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const GAMES = Number(opt('games', '6'));
const DIFFS = opt('diffs', 'easy,normal,hard').split(',');
const CRATES = opt('crates', '1') === '1';
const VERBOSE = argv.includes('--v');

const agg = {};
const problems = [];
for (const diff of DIFFS) {
  const A = agg[diff] = { games: 0, shots: 0, hitShots: 0, dealt: 0, selfPts: 0, fallPts: 0, fallPtsAiming: 0, falls: 0, wins: [0, 0, 0],
    aegisTurn: [], faultTurn: [], blinkTurn: [], idx: {}, selfByWeapon: {}, maxPhase: {}, crates: 0, collected: 0, absorbed: 0, drove: 0 };
  for (let gi = 0; gi < GAMES; gi++) {
    const biome = BIOME_IDS[gi % BIOME_IDS.length];
    const seed = Number(opt('seed0', '1000')) + gi * 37 + DIFFS.indexOf(diff) * 7;
    const g = new Game();
    const evs = [];
    const turnLog = [];
    g.events.on(e => evs.push({ ...e, gt: g.state.phaseTime, gph: g.state.phase }));
    g.newMatch({ players: [{ name: 'A', kind: 'cpu', difficulty: diff }, { name: 'B', kind: 'cpu', difficulty: diff }],
      biome, crates: CRATES, seed, attract: false });
    const st = g.state;
    let phase = st.phase, phaseStart = 0, simT = 0, fuel0 = [FUEL_PER_GAME, FUEL_PER_GAME];
    const err = m => problems.push(`[${diff} ${biome} seed=${seed}] ${m}`);
    while (st.phase !== 'matchOver' && simT < 2400) {
      g.update(1 / 60);
      simT += 1 / 60;
      if (st.phase !== phase) {
        const dur = simT - phaseStart;
        A.maxPhase[phase] = Math.max(A.maxPhase[phase] ?? 0, dur);
        if (dur > 20) err(`phase ${phase} lasted ${dur.toFixed(1)}s`);
        phase = st.phase; phaseStart = simT;
      }
      for (const t of st.tanks) if (!(Number.isFinite(t.x) && Number.isFinite(t.y))) { err('NaN tank'); simT = 1e9; }
    }
    if (st.phase !== 'matchOver') { err(`no matchOver after ${simT.toFixed(0)}s, phase=${st.phase} turn=${st.turn} shots=${shotsLeft(st.tanks[0])},${shotsLeft(st.tanks[1])}`); continue; }
    A.games++;
    // ---- checks ----
    const of = t => evs.filter(e => e.type === t);
    const dmg = of('damage');
    const sc = [0, 0];
    for (const d of dmg) {
      if (d.scorer !== 1 - d.target) err(`damage scorer ${d.scorer} for target ${d.target}`);
      sc[d.scorer] += d.amount;
      if (d.scoreAfter !== sc[d.scorer]) err(`scoreAfter ${d.scoreAfter} != running ${sc[d.scorer]}`);
      A.absorbed += d.absorbed;
    }
    if (sc[0] !== st.tanks[0].score || sc[1] !== st.tanks[1].score) err(`score mismatch events ${sc} vs state ${st.tanks.map(t => t.score)}`);
    for (let i = 0; i < 2; i++) if (st.tanks[i].damageTaken !== st.tanks[1 - i].score) err(`damageTaken[${i}] ${st.tanks[i].damageTaken} != rival score`);
    const mo = of('matchOver');
    if (mo.length !== 1) err(`matchOver x${mo.length}`);
    const s = st.tanks.map(t => t.score);
    const expW = s[0] === s[1] ? null : s[0] > s[1] ? 0 : 1;
    if (mo[0].winner !== expW) err(`winner ${mo[0].winner} expected ${expW}`);
    A.wins[expW === null ? 2 : expW]++;
    const ls = of('lastShot');
    if (ls.length !== 1) err(`lastShot x${ls.length}`);
    const fires = of('fire');
    const col = of('crate').filter(c => c.phase === 'collect');
    const spawned = of('crate').filter(c => c.phase === 'spawn');
    A.crates += spawned.length; A.collected += col.length;
    if (spawned.length > CRATES_PER_GAME) err(`crates spawned ${spawned.length}`);
    if (fires.length !== 34 + col.length) err(`fires ${fires.length} vs 34+${col.length}`);
    if (shotsLeft(st.tanks[0]) + shotsLeft(st.tanks[1]) !== 0) err('shots left at matchOver');
    // Turn alternation & wind.
    const ts = of('turnStart');
    let prev = null, firedSinceTurn = 0;
    const skips = of('turnSkip').length;
    for (let i = 0; i < ts.length; i++) {
      const e = ts[i];
      if (i === 0) {
        if (e.player !== 0) err('first turn not player 0');
        if (Math.abs(e.wind) > MAX_WIND) err(`wind ${e.wind}`);
      } else {
        const ws = BIOMES[st.biome].windScale;
        if (Math.abs(e.wind - prev.wind) > 3 * ws + 0.051) err(`wind drift ${prev.wind}->${e.wind}`);
      }
      if (st.biome === 'lunar' && e.wind !== 0) err(`lunar wind ${e.wind}`);
      if (e.turn !== i + 1) err(`turn number ${e.turn} at #${i + 1}`);
      prev = e;
    }
    let alternBreaks = 0;
    for (let i = 1; i < ts.length; i++) if (ts[i].player === ts[i - 1].player) alternBreaks++;
    if (alternBreaks !== skips) err(`same player twice ${alternBreaks} times but ${skips} turnSkip`);
    if (ts.length !== fires.length) err(`turnStarts ${ts.length} vs fires ${fires.length}`);
    // Crate cutoff: shots left at spawn.
    for (const c of spawned) {
      const idx = evs.indexOf(c);
      const firesBefore = evs.slice(0, idx).filter(e => e.type === 'fire').length;
      const colBefore = evs.slice(0, idx).filter(e => e.type === 'crate' && e.phase === 'collect').length;
      const left = 34 + colBefore - firesBefore;
      if (left <= CRATE_CUTOFF_SHOTS) err(`crate spawned with ${left} shots left`);
    }
    // Weapon use: each player fires each weapon once (+bonus).
    for (let p = 0; p < 2; p++) {
      const used = fires.filter(f => f.player === p).map(f => f.weapon);
      for (const w of WEAPON_ORDER) if (!used.includes(w)) err(`P${p} never fired ${w}`);
      used.forEach((w, k) => { (A.idx[w] ??= []).push(k + 1); });
      const ai = used.indexOf('aegis'); A.aegisTurn.push(ai + 1);
      A.faultTurn.push(used.indexOf('faultline') + 1);
      A.blinkTurn.push(used.indexOf('blink') + 1);
    }
    // Per-shot analysis.
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      if (e.type !== 'damage') continue;
      if (e.weapon === 'fall') {
        A.falls++; A.fallPts += e.amount;
        if (e.by === null) A.fallPtsAiming += e.amount;
      } else if (e.by === e.target) {
        A.selfPts += e.amount;
        A.selfByWeapon[e.weapon] = (A.selfByWeapon[e.weapon] ?? 0) + e.amount;
      } else A.dealt += e.amount;
    }
    for (let p = 0; p < 2; p++) { A.shots += st.tanks[p].stats.shots; A.hitShots += st.tanks[p].stats.hits; if (st.tanks[p].fuel < FUEL_PER_GAME) A.drove++; }
    if (VERBOSE) console.log(diff, biome, seed, 'scores', s, 'hits', st.tanks.map(t => t.stats.hits), 'dealt', st.tanks.map(t => t.stats.damageDealt), 'falls->', [0, 1].map(p => dmg.filter(d => d.weapon === 'fall' && d.scorer === p).reduce((a, d) => a + d.amount, 0)), 'self->', [0, 1].map(p => dmg.filter(d => d.weapon !== 'fall' && d.by === d.target && d.scorer === p).reduce((a, d) => a + d.amount, 0)), 'absorbedBy', [0, 1].map(p => dmg.filter(d => d.target === p).reduce((a, d) => a + d.absorbed, 0)), 'fires', fires.length, 'skips', skips, 'crates', spawned.length, col.length, 'simT', simT.toFixed(0));
  }
}
const avg = a => a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : '-';
for (const [d, A] of Object.entries(agg)) {
  const n = A.games || 1;
  console.log(`\n== ${d}: games ${A.games} wins P0/P1/draw ${A.wins} | hitShots/shots ${A.hitShots}/${A.shots} (${(100 * A.hitShots / A.shots).toFixed(0)}%)`);
  console.log(`  per game: dealt ${(A.dealt / n).toFixed(0)}, self-damage pts ${(A.selfPts / n).toFixed(1)}, fall pts ${(A.fallPts / n).toFixed(1)} (while aiming/driving ${(A.fallPtsAiming / n).toFixed(1)}), falls ${(A.falls / n).toFixed(1)}, shield-absorbed ${(A.absorbed / n).toFixed(1)}`);
  console.log(`  crates spawned ${A.crates} collected ${A.collected}; tanks that drove ${A.drove}/${2 * A.games}`);
  console.log(`  aegis own-shot# avg ${avg(A.aegisTurn)} faultline ${avg(A.faultTurn)} blink ${avg(A.blinkTurn)}`);
  console.log(`  self dmg by weapon ${JSON.stringify(A.selfByWeapon)}`);
  console.log(`  avg own-shot index per weapon ${Object.entries(A.idx).map(([w, a]) => `${w}:${avg(a)}`).join(' ')}`);
  console.log(`  max phase durations ${Object.entries(A.maxPhase).map(([p, v]) => `${p}:${v.toFixed(1)}`).join(' ')}`);
}
console.log(`\nPROBLEMS (${problems.length}):`);
for (const p of problems.slice(0, 60)) console.log(' ', p);
