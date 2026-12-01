#!/usr/bin/env node
/**
 * Score-mode full-game playtest (headless Chrome): the human fires every weapon of the dealt arsenal once
 * (aimed with the CPU planner restricted to that weapon) while the CPU plays its own turns, until matchOver.
 * Checks the score cards, the picker's USED marks, the TURN x / (2 x dealt) counter, the FINAL SHOT banner
 * and the results screen against the state, and screenshots each stage.
 *
 *   node scripts/score-game.mjs [--mode classic|gravity] [--biome verdant] [--seed 11] [--speed 4] [--out shots/score]
 *     [--size 1600x900] [--arsenal 10|15|all (15)] [--wind off|on|strong (off)] [--terrain <layout>|random (random)]
 *
 * Deal: state.arsenal has the requested size (10/15, or the whole mode arsenal), both tanks start with one
 * shot of exactly those weapons, and the game lasts 2 x dealt turns (plus crate bonus shots). Classic:
 * state.layout is a real layout (the requested one unless random); Gravity Well: null. Wind: 'off' is 0 on
 * every turn with the HUD's calm gauge; 'on'/'strong' blow on windy Classic biomes ('strong' opens at
 * >= STRONG_WIND_MIN x MAX_WIND); Gravity Well is always calm. New weapons must show their signature
 * events (meteor, chain, split, acid, wall, eruption, sinkhole) unless the shot fizzled, left the world or
 * hit a body.
 *
 * --mode gravity (Gravity Well interspace; --biome defaults to nebula): also checks the space biome, a
 * floorless islands battlefield with the two tanks on their own asteroids at different heights (>= 150 px),
 * 3-5 bodies with at most one black hole, anchoring (no falls, no fall damage, tanks hold their rock), no
 * crates at all, the Gravity Well arsenal (Comet instead of Faultline), the HUD's GRAVITY WELL badge, that no explosion/damage ever happens inside a body,
 * and fires one weapon (magma) deliberately into a body: it must be absorbed (bodyImpact) with no explosion,
 * no damage, no lava and the terrain unchanged. Freezes briefly on the first slingshots and body impacts
 * for screenshots (10-sling-*, 11-impact-*).
 *
 * Both modes: skill-shot events must be consistent with the scores: every `skillShot` follows a rival
 * `damage` by the same scorer caused by that player's shot (by === player, never a fall), score = damage
 * points + skill bonus points, stats.skillPoints matches and stats.bestShot.points is exactly the best
 * per-shot bonus total. Near misses: at most one per shot (fire to fire), 0 < distance <= NEAR_MISS_DISTANCE,
 * by the shooter, and never on a shot that damaged the rival. Galactic Core always has exactly one black
 * hole, Nebula Drift none.
 *
 * Exit code 2 on console errors or failed checks.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const mode = opt('mode', 'classic') === 'gravity' ? 'gravity' : 'classic';
const gravity = mode === 'gravity';
const biome = opt('biome', gravity ? 'nebula' : 'verdant');
const seed = opt('seed', '11');
const speed = Number(opt('speed', '4'));
const outDir = resolve(opt('out', gravity ? `shots/score-gravity-${biome}` : 'shots/score'));
const [vw, vh] = opt('size', '1600x900').split('x').map(Number);
const base = opt('base', 'http://127.0.0.1:5180');
const arsenalOpt = ['10', '15', 'all'].includes(opt('arsenal', '15')) ? opt('arsenal', '15') : '15';
const windOpt = ['off', 'on', 'strong'].includes(opt('wind', 'off')) ? opt('wind', 'off') : 'off';
const terrainOpt = opt('terrain', 'random');
mkdirSync(outDir, { recursive: true });

/** The dealt arsenal (state.arsenal), read once the game is up. */
let ORDER = [];
/** Signature event of each new weapon's shot. */
const SIGNATURE = { meteor: 'meteor', domino: 'chain', hydra: 'split', acid: 'acid', rampart: 'wall', caldera: 'eruption', sinkhole: 'sinkhole' };

const errors = [];
const fails = [];
const check = (ok, msg) => { if (!ok) { fails.push(msg); console.log('  FAIL', msg); } };

const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: vw, height: vh } });
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e.stack || e.message)));
let curSpeed = speed;
/** waitForFunction that also services the freeze-frames requested by the page (screenshots them, resumes). */
const waitQA = async (cond, timeout = 120000) => {
  const t0 = Date.now();
  for (;;) {
    const h = await page.waitForFunction(
      c => (window.__qa?.log.freeze?.ready ? 'freeze' : new Function(`return (${c})()`)() ? 'ok' : false),
      cond.toString(), { timeout: Math.max(1000, timeout - (Date.now() - t0)), polling: 50 });
    if ((await h.jsonValue()) === 'ok') return;
    const name = await page.evaluate(() => window.__qa.log.freeze.name);
    await page.waitForTimeout(120);
    await shot(name);
    await page.evaluate(sp => { window.__qa.log.freeze = null; window.__cc.setTimeScale(sp); }, curSpeed);
  }
};
const shot = async name => { await page.screenshot({ path: `${outDir}/${name}.png` }); console.log('  shot', name); };

try {
  await page.goto(`${base}/?play=cpu&mode=${mode}&biome=${biome}&seed=${seed}&mute=1&difficulty=normal&arsenal=${arsenalOpt}&wind=${windOpt}&terrain=${terrainOpt}`, { waitUntil: 'load', timeout: 120000 }); // generous: a busy machine
  await page.waitForFunction(() => window.__cc?.game?.canControl(), null, { timeout: 30000 });
  await page.evaluate(async () => {
    const { planShot } = await import('/src/sim/ai.ts');
    const { Rng } = await import('/src/core/rng.ts');
    const g = window.__cc.game;
    const log = { events: {}, dmg: [0, 0], lastShot: 0, matchOver: null, skips: 0,
      inBody: [], offSurface: [], impacts: [], slings: 0, impactKinds: {}, freeze: null, turnLog: [],
      skill: [0, 0], skillEvents: 0, skillOrphans: [], nearMiss: 0, falls: [], fallDmg: 0, crates: 0, maxCrates: 0,
      drift: [0, 0], prev: null, bestBonus: [0, 0],
      // Per shot (fire to fire): shooter, rival damage dealt, bonus points, near misses.
      shot: null, shotBest: [0, 0], nearMissBad: [], shots: [], winds: [] };
    const { NEAR_MISS_DISTANCE } = await import('/src/core/constants.ts');
    const endShot = () => {
      const s = log.shot;
      if (!s) return;
      if (s.nearMiss.length > 1) log.nearMissBad.push(`${s.nearMiss.length} near misses in one shot (p${s.player} ${s.weapon})`);
      if (s.nearMiss.length && s.hitRival) log.nearMissBad.push(`near miss on a shot that damaged the rival (p${s.player} ${s.weapon})`);
      log.shotBest[s.player] = Math.max(log.shotBest[s.player], s.bonus);
      log.shots.push({ player: s.player, weapon: s.weapon, types: [...s.types] });
      log.shot = null;
    };
    const home = g.state.tanks.map(t => ({ x: t.x, y: t.y }));
    const bodyById = id => (g.state.bodies ?? []).find(b => b.id === id);
    const inBody = (x, y) => (g.state.bodies ?? []).some(b => Math.hypot(x - b.x, y - b.y) < b.radius - 1);
    /** Run at real speed for `ms`, then freeze the sim so the harness can take a screenshot. */
    const freeze = (name, ms) => {
      if (log.freeze || log.lastShot) return;
      log.freeze = { name, ready: false };
      window.__cc.setTimeScale(1);
      setTimeout(() => { window.__cc.setTimeScale(0); log.freeze.ready = true; }, ms);
    };
    g.events.on(e => {
      log.turnLog.push(e.type);
      if (e.type === 'fire') { endShot(); log.shot = { player: e.player, weapon: e.weapon, hitRival: false, bonus: 0, nearMiss: [], types: new Set() }; }
      if (log.shot) log.shot.types.add(e.type);
      if (e.type === 'turnStart') log.winds.push(e.wind);
      if (e.type === 'damage' && log.shot && e.by === log.shot.player && e.target !== log.shot.player) log.shot.hitRival = true;
      if (e.type === 'nearMiss') {
        if (!log.shot) log.nearMissBad.push('near miss outside a shot');
        else {
          log.shot.nearMiss.push(e);
          if (e.player !== log.shot.player) log.nearMissBad.push(`near miss by p${e.player} during p${log.shot.player}'s shot`);
        }
        if (!(e.distance > 0 && e.distance <= NEAR_MISS_DISTANCE)) log.nearMissBad.push(`near miss distance ${e.distance}`);
      }
      if (e.type === 'matchOver') endShot();
      if ((e.type === 'explosion' || e.type === 'damage' || e.type === 'mound') && inBody(e.x, e.y)) log.inBody.push(`${e.type}@${e.x | 0},${e.y | 0}`);
      if (e.type === 'bodyImpact') {
        const b = bodyById(e.bodyId);
        const d = b ? Math.hypot(e.x - b.x, e.y - b.y) - b.radius : NaN;
        if (!(Math.abs(d) <= 3)) log.offSurface.push(`${e.kind}#${e.bodyId} d=${d}`);
        log.impacts.push({ kind: e.kind, weapon: e.weapon, owner: e.owner });
        if (!log.impactKinds[e.kind]) { log.impactKinds[e.kind] = 1; freeze(`11-impact-${e.kind}`, e.kind === 'blackHole' ? 520 : 300); }
      }
      if (e.type === 'turnStart' && log.capture) {
        log.capture = false;
        log.captured = { events: log.turnLog.slice(), hash: window.__qa.terrainHash(), scores: g.state.tanks.map(t => t.score),
          hazards: g.state.hazards.length };
      }
      if (e.type === 'slingshot' && ++log.slings <= 2) freeze(`10-sling-${log.slings}`, 380);
      log.events[e.type] = (log.events[e.type] ?? 0) + 1;
      if (e.type === 'damage') log.dmg[e.scorer] += e.amount;
      if (e.type === 'damage' && e.weapon === 'fall') log.fallDmg += e.amount;
      if (e.type === 'skillShot') {
        // Score = damage points + skill bonus points; each bonus follows the rival damage it rewards.
        log.dmg[e.player] += e.points; log.skill[e.player] += e.points; log.skillEvents++;
        log.bestBonus[e.player] = Math.max(log.bestBonus[e.player], e.bonus);
        const d = log.prev;
        if (!(d && d.type === 'damage' && d.scorer === e.player && d.target !== e.player && d.target === 1 - e.player
          && d.by === e.player && d.weapon !== 'fall' && e.points === Math.round(d.amount * e.bonus) && e.points > 0))
          log.skillOrphans.push(`${e.kinds.join('+')} +${e.points} after ${d?.type} (by ${d?.by}, ${d?.weapon})`);
        if (!log.shot || log.shot.player !== e.player) log.skillOrphans.push(`${e.kinds.join('+')} +${e.points} outside p${e.player}'s shot`);
        else log.shot.bonus += e.points;
        if (log.skillEvents === 1) freeze('12-skill-callout', 700);
      }
      if (e.type === 'nearMiss' && ++log.nearMiss === 1) freeze('13-so-close', 450);
      // (a Blink arrival lands in place: fallDistance ~0, no damage)
      if (e.type === 'tankLanded' && !e.intro && (e.fallDistance > 2 || e.damage > 0)) log.falls.push(`p${e.player} ${e.fallDistance | 0}px dmg ${e.damage}`);
      if (e.type === 'crate') log.crates++;
      if (e.type === 'teleport') { home[e.player] = { x: e.toX, y: e.toY }; }
      if (e.type === 'turnEnd') {
        log.maxCrates = Math.max(log.maxCrates, g.state.crates.length);
        g.state.tanks.forEach((t, i) => { log.drift[i] = Math.max(log.drift[i], Math.abs(t.y - home[i].y)); });
      }
      log.prev = e;
      if (e.type === 'lastShot') { log.lastShot++; log.lastShotAt = performance.now(); }
      if (e.type === 'turnSkip') log.skips++;
      if (e.type === 'matchOver') log.matchOver = e;
    });
    const rng = new Rng(1234);
    window.__qa = {
      log,
      terrainHash() {
        const px = g.state.terrain.px;
        let h = 2166136261;
        for (let i = 0; i < px.length; i++) h = Math.imul(h ^ px[i], 16777619);
        return h >>> 0;
      },
      /**
       * A robust angle/power whose aim guide ends on a body surface (Gravity Well), or null.
       * Grazing and slingshot paths are chaotic (a hair of drift turns them into misses), so every
       * candidate is scored by how head-on it strikes (incoming direction vs the inward normal), and
       * the ±1° / ±1 power neighbours must end on the same body too.
       */
      aimAtBody(weapon) {
        const st = g.state, me = st.tanks[st.activePlayer];
        const keep = { w: me.weapon, a: me.angle, p: me.power, mode: st.config.mode };
        me.weapon = weapon;
        // Gravity Well caps the aim guide at GRAVITY_AIM_GUIDE_MAX px; the QA planner needs the whole path,
        // so it traces with the mode flag lifted (same bodies, bodyPull and terrain).
        st.config.mode = 'classic';
        const hit = (a, p) => {
          me.angle = a; me.power = p;
          const pts = g.aimGuide(1e6);
          if (pts.length < 2) return null;
          const end = pts[pts.length - 1], prev = pts[pts.length - 2];
          const b = st.bodies.find(b => Math.abs(Math.hypot(end.x - b.x, end.y - b.y) - b.radius) < 2.5);
          if (!b) return null;
          const dx = end.x - prev.x, dy = end.y - prev.y, nx = b.x - end.x, ny = b.y - end.y;
          const head = (dx * nx + dy * ny) / ((Math.hypot(dx, dy) * Math.hypot(nx, ny)) || 1);
          return { body: b, head };
        };
        const cands = [];
        try {
          for (let a = 10; a <= 170; a += 2) {
            for (let p = 30; p <= 99; p += 3) {
              const h = hit(a, p);
              if (h && h.head > 0.3) cands.push({ angle: a, power: p, body: h.body, head: h.head });
            }
          }
          cands.sort((x, y) => y.head - x.head);
          for (const c of cands) {
            const stable = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([da, dp]) => hit(c.angle + da, c.power + dp)?.body === c.body);
            if (stable) return { angle: c.angle, power: c.power, body: c.body.kind, head: Math.round(c.head * 100) / 100 };
          }
          return null;
        } finally {
          Object.assign(me, { weapon: keep.w, angle: keep.a, power: keep.p });
          st.config.mode = keep.mode;
        }
      },
      /**
       * Plans a body shot and fires it in the same task (no frame can run in between, so nothing can
       * drift between the plan and the shot), arming the per-turn capture log first.
       */
      fireIntoBody(weapon) {
        const into = this.aimAtBody(weapon);
        if (!into) return null;
        const l = log;
        l.turnLog = []; l.capture = true; l.preHash = this.terrainHash();
        l.preScores = g.state.tanks.map(t => t.score);
        into.fired = window.__cc.fire(into.angle, into.power, weapon);
        return into;
      },
      /** Aim for `weapon` with the hard CPU planner looking at only that weapon. */
      aim(weapon) {
        const st = g.state, me = st.tanks[st.activePlayer];
        const saved = { ...me.ammo };
        for (const k of Object.keys(me.ammo)) me.ammo[k] = k === weapon ? 1 : 0;
        let plan;
        try { plan = planShot(st, st.activePlayer, 'hard', rng, undefined, false); } finally { Object.assign(me.ammo, saved); }
        return { angle: plan.angle, power: plan.power };
      },
      ui() {
        const txt = s => document.querySelector(s)?.textContent?.trim() ?? null;
        return {
          turn: txt('.cc-top__txt'),
          cards: [...document.querySelectorAll('.cc-score__num')].map(e => e.textContent),
          state: g.state.tanks.map(t => t.score),
          phase: g.state.phase,
        };
      },
    };
  });
  await page.evaluate(s => window.__cc.setTimeScale(s), speed);
  await shot('01-start');
  const ui0 = await page.evaluate(() => window.__qa.ui());
  console.log('start', JSON.stringify(ui0));
  const g0 = await page.evaluate(async () => {
    const st = window.__cc.game.state;
    const { dealArsenal } = await import('/src/core/weapons.ts');
    const { TERRAIN_LAYOUTS } = await import('/src/core/layouts.ts');
    const { BIOMES } = await import('/src/core/biomes.ts');
    const { MAX_WIND } = await import('/src/core/constants.ts');
    const held = t => Object.keys(t.ammo).filter(k => t.ammo[k] > 0).sort();
    return { mode: st.config.mode, biome: st.biome, wind: st.wind, bodies: (st.bodies ?? []).map(b => b.kind),
      floor: st.terrain.floor, crates: st.config.crates, ys: st.tanks.map(t => Math.round(t.y)),
      airborne: st.tanks.map(t => t.airborne), arsenal: [...st.arsenal], held: st.tanks.map(held),
      ammoTotal: st.tanks.map(t => Object.values(t.ammo).reduce((a, b) => a + b, 0)),
      redeal: dealArsenal(st.config.mode, st.config.arsenal ?? 'all', st.seed),
      cfg: { arsenal: st.config.arsenal, wind: st.config.wind, terrain: st.config.terrain },
      layout: st.layout, layouts: [...TERRAIN_LAYOUTS], windScale: BIOMES[st.biome].windScale, MAX_WIND,
      STRONG_WIND_MIN: 0.45 /* src/sim/game.ts */, selected: st.tanks.map(t => t.weapon),
      badge: document.querySelector('.cc-wind')?.classList.contains('is-gravity') ?? null,
      calm: document.querySelector('.cc-wind')?.classList.contains('is-off') ?? null };
  });
  console.log('setup', JSON.stringify({ ...g0, held: undefined, redeal: undefined }));
  ORDER = g0.arsenal;
  const dealt = ORDER.length;
  check(/^1\s*\/\s*(\d+)/.test(ui0.turn?.replace(/^\D+/, '') ?? '') && Number(/\/\s*(\d+)/.exec(ui0.turn)?.[1]) === 2 * dealt,
    `turn label at start: ${ui0.turn} (expected 1 / ${2 * dealt})`);
  check(String(g0.cfg.arsenal) === arsenalOpt && g0.cfg.wind === (gravity ? 'off' : windOpt),
    `config arsenal/wind ${g0.cfg.arsenal}/${g0.cfg.wind} expected ${arsenalOpt}/${gravity ? 'off' : windOpt}`);
  check(arsenalOpt === 'all' ? dealt === 23 || dealt === 24 : dealt === Number(arsenalOpt), `dealt ${dealt} weapons for --arsenal ${arsenalOpt}`);
  check(new Set(ORDER).size === dealt, `duplicate weapons in the deal ${ORDER}`);
  check(JSON.stringify(g0.redeal) === JSON.stringify(ORDER), `state.arsenal is not dealArsenal(mode, size, state.seed)`);
  for (const i of [0, 1]) {
    check(JSON.stringify(g0.held[i]) === JSON.stringify([...ORDER].sort()), `p${i} holds ${g0.held[i]} vs deal ${ORDER}`);
    check(g0.ammoTotal[i] === dealt, `p${i} starts with ${g0.ammoTotal[i]} shots (dealt ${dealt})`);
  }
  check(g0.selected[0] === ORDER[0], `p0 starts on ${g0.selected[0]} (expected ${ORDER[0]})`);
  if (gravity) check(g0.layout === null, `Gravity Well layout ${g0.layout}`);
  else {
    check(g0.layouts.includes(g0.layout), `classic layout ${g0.layout}`);
    check(terrainOpt === 'random' || g0.layout === terrainOpt, `layout ${g0.layout} expected ${terrainOpt}`);
  }
  const windy = !gravity && g0.windScale > 0 && windOpt !== 'off';
  if (!windy) check(g0.wind === 0, `wind ${g0.wind} at start (setting ${windOpt}, ${mode})`);
  if (!gravity && windOpt === 'off' && g0.windScale > 0) check(g0.calm === true, 'HUD wind gauge is not in the calm (off) state');
  if (windy && windOpt === 'strong') check(Math.abs(g0.wind) >= g0.STRONG_WIND_MIN * g0.MAX_WIND - 0.05, `strong wind opens at ${g0.wind}`);
  check(g0.mode === mode, `config.mode ${g0.mode} expected ${mode}`);
  if (gravity) {
    check(['nebula', 'galaxy'].includes(g0.biome), `gravity biome ${g0.biome}`);
    check(biome === 'random' || g0.biome === biome, `biome ${g0.biome} expected ${biome}`);
    check(g0.bodies.length >= 3 && g0.bodies.length <= 5, `interspace body count ${g0.bodies.length} (3-5)`);
    check(g0.floor === false, `interspace terrain has a floor (${g0.floor})`);
    check(Math.abs(g0.ys[0] - g0.ys[1]) >= 150, `asteroid heights too close: ${g0.ys}`);
    check(g0.airborne.every(a => !a), `tank airborne at start ${g0.airborne}`);
    check(g0.crates === false, `gravity game config.crates ${g0.crates}`);
    check(!g0.arsenal.includes('faultline') && (arsenalOpt !== 'all' || g0.arsenal.includes('comet')),
      `gravity arsenal ${g0.arsenal}`);
    const holes = g0.bodies.filter(k => k === 'blackHole').length;
    check(g0.biome === 'galaxy' ? holes === 1 : g0.biome === 'nebula' ? holes === 0 : holes <= 1,
      `${g0.biome} has ${holes} black holes (Galactic Core: exactly 1, Nebula Drift: none)`);
    check(g0.badge === true, 'HUD shows no GRAVITY WELL badge');
  } else {
    check(g0.bodies.length === 0, `classic game has ${g0.bodies.length} bodies`);
    check(g0.badge === false, 'classic HUD shows the gravity badge');
    check(g0.floor !== false, 'classic terrain has no floor');
    check(!g0.arsenal.includes('comet') && (arsenalOpt !== 'all' || g0.arsenal.includes('faultline')), `classic arsenal ${g0.arsenal}`);
  }

  let fired = 0;
  // The arsenal once in ORDER, then any crate bonus shots until the human is out of shots.
  const queue = [...ORDER];
  // Gravity Well: one blast weapon of the deal goes deliberately into a body (magma when dealt).
  const BODY_SHOT = ['magma', 'thunderhead', 'ember', 'acid', 'caldera', 'sinkhole', 'domino', 'burrower', 'tesla', 'skipper']
    .find(w => ORDER.includes(w));
  if (gravity) check(BODY_SHOT !== undefined, `no blast weapon for the body shot in ${ORDER}`);
  const ACTION = ORDER.includes('singularity') ? 'singularity' : ORDER[Math.min(5, dealt - 1)];
  for (let guard = 0; guard < 60; guard++) {
    let weapon = queue.shift();
    // Wait for the human's turn (or the end).
    await waitQA(() => {
      const g = window.__cc.game;
      return g.state.phase === 'matchOver' || (g.canControl() && g.state.phaseTime > 0.3);
    });
    const st = await page.evaluate(() => ({ phase: window.__cc.game.state.phase, ammo: window.__cc.game.state.tanks[0].ammo }));
    if (st.phase === 'matchOver') { console.log('matchOver early'); break; }
    if (!weapon) weapon = Object.keys(st.ammo).find(k => st.ammo[k] > 0);
    if (!weapon) break;
    if (!(st.ammo[weapon] > 0)) { console.log('  skip (spent)', weapon); continue; }
    await page.waitForTimeout(700); // let the score count-up finish
    const pre = await page.evaluate(() => window.__qa.ui());
    // Settle the count-up animation before comparing cards with state.
    check(JSON.stringify(pre.cards) === JSON.stringify(pre.state.map(String)), `cards ${pre.cards} vs state ${pre.state} before ${weapon}`);
    if (fired === 8) {
      await page.evaluate(() => window.__cc.hud.toggleWeaponPicker(true));
      await page.waitForTimeout(500);
      await shot('03-picker-mid');
      // Expected: weapons with no ammo left (8 fired, minus any a supply crate restocked).
      // Only the mode's arsenal is listed (startingAmmo gives 0 to the other mode's weapon).
      const [used, spent] = await page.evaluate(order => [[...document.querySelectorAll('.is-empty')].length,
        order.filter(k => !(window.__cc.game.state.tanks[0].ammo[k] > 0)).length], ORDER);
      check(used === spent, `picker greyed cells = ${used} (expected ${spent})`);
      await page.evaluate(() => window.__cc.hud.toggleWeaponPicker(false));
    }
    if (fired === 4) await shot('02-turn-mid');
    if (fired === 1) {
      const first = ORDER[0];
      const spent = await page.evaluate(w => window.__cc.game.state.tanks[0].ammo[w] > 0 ? 'restocked' : window.__cc.fire(45, 50, w), first);
      check(spent !== true, `fire() accepted the spent ${first}`);
    }
    let aim = await page.evaluate(w => window.__qa.aim(w), weapon);
    let ok;
    if (gravity && weapon === BODY_SHOT) {
      // Deliberately into a body: it must be swallowed whole (no crater, damage or lava).
      // Planned and fired in one evaluate so the shot is exactly the one that was checked.
      const into = await page.evaluate(w => window.__qa.fireIntoBody(w), weapon);
      check(into !== null, `no ${weapon} shot found that ends on a body`);
      if (into) {
        aim = into;
        ok = into.fired;
        console.log(`  ${weapon} aimed into a ${into.body} (head-on ${into.head})`);
      }
    }
    ok ??= await page.evaluate(([a, p, w]) => window.__cc.fire(a, p, w), [aim.angle, aim.power, weapon]);
    check(ok, `fire ${weapon} refused`);
    fired++;
    console.log(`  #${fired} ${weapon} a=${aim.angle.toFixed(1)} p=${aim.power.toFixed(1)} turn=${pre.turn} scores=${pre.state}`);
    if (await page.evaluate(() => window.__qa.log.lastShot > 0)) {
      await page.evaluate(() => window.__cc.setTimeScale(1));
      console.log('  (that was the final shot of the game)');
      break;
    }
    if (fired === 3) {
      const again = await page.evaluate(w => { const g = window.__cc.game; return g.state.phase === 'aiming' && g.canControl() ? window.__cc.fire(60, 60, w) : 'n/a'; }, weapon);
      check(again !== true, 'a spent weapon fired twice');
    }
    if (weapon === ACTION) { await page.waitForTimeout(1200 / speed * 2); await shot('04-action'); }
  }
  // A spent weapon must be refused.
  // Final shot: the CPU fires last (turn 34). Catch the banner at real speed.
  await waitQA(() => window.__qa.log.lastShot > 0 || window.__cc.game.state.phase === 'matchOver');
  await page.evaluate(() => window.__cc.setTimeScale(1));
  await page.waitForTimeout(250);
  await shot('05-final-shot-banner');
  const fin = await page.evaluate(() => window.__qa.ui());
  console.log('final', JSON.stringify(fin));
  await page.waitForTimeout(1300);
  await shot('06-final-cinematic');
  await page.evaluate(s => window.__cc.setTimeScale(s), speed);
  await page.waitForFunction(() => window.__cc.game.state.phase === 'matchOver', null, { timeout: 60000 });
  await page.evaluate(() => window.__cc.setTimeScale(1));
  await page.waitForTimeout(600);
  await shot('07-game-over-beat');
  await page.waitForTimeout(3200);
  await shot('08-results');
  const res = await page.evaluate(() => {
    const g = window.__cc.game, st = g.state, l = window.__qa.log;
    return {
      scores: st.tanks.map(t => t.score), winner: st.matchWinner, matchOver: l.matchOver, dmg: l.dmg,
      lastShot: l.lastShot, skips: l.skips, menu: window.__cc.menus.current(), turnLabel: document.querySelector('.cc-top__txt')?.textContent,
      ammo: st.tanks.map(t => Object.values(t.ammo).reduce((a, b) => a + b, 0)), shots: st.tanks.map(t => t.stats.shots),
      overlay: document.getElementById('overlay')?.innerText.replace(/\s+/g, ' ').slice(0, 400),
      events: l.events, inBody: l.inBody, offSurface: l.offSurface, impacts: l.impacts.length, slings: l.slings,
      captured: l.captured ?? null, preHash: l.preHash ?? null, preScores: l.preScores ?? null,
      skill: l.skill, skillEvents: l.skillEvents, skillOrphans: l.skillOrphans, nearMiss: l.nearMiss,
      nearMissBad: l.nearMissBad, shotBest: l.shotBest,
      statSkill: st.tanks.map(t => t.stats.skillPoints), best: st.tanks.map(t => t.stats.bestShot),
      falls: l.falls, fallDmg: l.fallDmg, crateEvents: l.crates, maxCrates: l.maxCrates, drift: l.drift.map(Math.round),
      shotLog: l.shots, winds: l.winds, fires: l.events.fire ?? 0,
    };
  });
  console.log('result', JSON.stringify({ ...res, shotLog: undefined, winds: undefined }, null, 1));
  console.log('winds', res.winds.join(' '));
  // Game length: 2 x dealt turns plus any crate bonus shots; every dealt weapon fired by both players.
  check(res.fires >= 2 * dealt && res.winds.length >= 2 * dealt, `${res.fires} shots / ${res.winds.length} turns for a deal of ${dealt}`);
  for (const p of [0, 1]) {
    const fw = new Set(res.shotLog.filter(s => s.player === p).map(s => s.weapon));
    const missing = ORDER.filter(w => !fw.has(w));
    check(missing.length === 0, `p${p} never fired ${missing}`);
  }
  // Wind: off (or Gravity Well / airless) = calm every turn; on/strong blow on windy Classic worlds.
  if (!windy) check(res.winds.every(w => w === 0), `wind blew with setting ${windOpt}: ${res.winds}`);
  else check(res.winds.some(w => w !== 0) && res.winds.every(w => Math.abs(w) <= g0.MAX_WIND), `wind ${windOpt}: ${res.winds}`);
  // New weapons: their signature events (unless the shot was lost to a body / the world edge).
  const lost = new Set(['bodyImpact', 'fizzle', 'outOfBounds']);
  const newShots = res.shotLog.filter(s => SIGNATURE[s.weapon]);
  for (const s of newShots) {
    const ok = s.types.includes(SIGNATURE[s.weapon]) || s.types.some(t => lost.has(t));
    check(ok, `p${s.player} ${s.weapon}: no '${SIGNATURE[s.weapon]}' event (${s.types.join(',')})`);
  }
  console.log('new weapons', newShots.map(s => `p${s.player}:${s.weapon}=${s.types.includes(SIGNATURE[s.weapon]) ? 'ok' : 'lost'}`).join(' '));
  check(res.menu === 'matchOver', `menu ${res.menu}`);
  check(res.lastShot === 1, `lastShot events ${res.lastShot}`);
  check(JSON.stringify(res.dmg) === JSON.stringify(res.scores), `damage + skill sum ${res.dmg} vs scores ${res.scores}`);
  check(JSON.stringify(res.skill) === JSON.stringify(res.statSkill), `skillShot points ${res.skill} vs stats.skillPoints ${res.statSkill}`);
  check(res.skillOrphans.length === 0, `skillShot not right after its rival damage: ${res.skillOrphans.join('; ')}`);
  res.best.forEach((b, i) => check((b?.points ?? 0) === res.shotBest[i] && (b?.points ?? 0) <= res.skill[i],
    `bestShot p${i} ${JSON.stringify(b)} vs best per-shot bonus ${res.shotBest[i]} (skill total ${res.skill[i]})`));
  check(res.nearMissBad.length === 0, `near misses: ${res.nearMissBad.join('; ')}`);
  if (res.skill.some(n => n > 0)) check(/skill bonus/i.test(res.overlay), 'results screen shows no skill bonus');
  const exp = res.scores[0] === res.scores[1] ? null : res.scores[0] > res.scores[1] ? 0 : 1;
  check(res.winner === exp && res.matchOver?.winner === exp, `winner ${res.winner}/${res.matchOver?.winner} expected ${exp}`);
  check(res.ammo.every(n => n === 0), `ammo left ${res.ammo}`);
  for (const s of res.scores) check(res.overlay.includes(String(s)), `results screen missing score ${s}`);
  if (gravity) {
    check(res.inBody.length === 0, `explosion/damage/mound inside a body: ${res.inBody.join(' ')}`);
    check(res.offSurface.length === 0, `bodyImpact not on the surface: ${res.offSurface.join(' ')}`);
    check(res.impacts + res.slings > 0, 'no bodyImpact or slingshot in a whole Gravity Well game');
    check(res.falls.length === 0 && res.fallDmg === 0, `anchored tanks fell: ${res.falls.join('; ')} (fall dmg ${res.fallDmg})`);
    check(res.crateEvents === 0 && res.maxCrates === 0, `crates in Gravity Well: ${res.crateEvents} events, max ${res.maxCrates}`);
    const c = res.captured;
    check(c !== null, 'deliberate body shot not captured');
    if (c) {
      const types = new Set(c.events);
      check(types.has('bodyImpact'), `body shot: no bodyImpact (${[...types]})`);
      for (const t of ['explosion', 'damage', 'mound', 'lava', 'quake', 'teleport', 'singularity', 'beam', 'acid', 'eruption', 'sinkhole', 'chain', 'wall', 'meteor']) check(!types.has(t), `body shot produced ${t}`);
      check(c.hash === res.preHash, 'body shot changed the terrain');
      check(JSON.stringify(c.scores) === JSON.stringify(res.preScores), `body shot changed scores ${res.preScores} -> ${c.scores}`);
      check(c.hazards === 0, `body shot left ${c.hazards} hazards`);
    }
  } else {
    check((res.events.bodyImpact ?? 0) + (res.events.slingshot ?? 0) === 0, 'classic game emitted body events');
  }
  const head = exp === null ? 'DRAW' : exp === 0 ? 'VICTORY' : 'DEFEAT';
  check(res.overlay.toUpperCase().includes(head), `results headline should include ${head}`);
} catch (err) {
  errors.push(`harness: ${err.stack || err.message}`);
  await shot('99-error').catch(() => undefined);
} finally {
  await browser.close();
}
for (const e of errors) console.log('ERROR', e);
console.log(`[score-game] ${fails.length} failed checks, ${errors.length} errors; shots in ${outDir}`);
if (fails.length || errors.length) process.exit(2);
