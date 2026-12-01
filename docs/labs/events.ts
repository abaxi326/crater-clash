/**
 * Live lab 'events': a real, headless Game (src/sim/game.ts) playing CPU vs CPU (hard) while the lab
 * subscribes to game.events (the same EventBus FX, audio, camera and HUD listen to). The lab drives
 * the sim exactly like main.ts does in principle, update(dt) per frame, only with a fixed
 * dt = 1/60 and a speed multiplier (several updates per animation frame). Nothing is rendered by the
 * game's renderer: the minimap below is drawn from GameState alone, which is the point: the sim is
 * DOM-free and presentation is a pure function of state + events.
 */
import { WORLD_H, WORLD_W } from '../../src/core/constants.ts';
import type { GameEvent } from '../../src/core/events.ts';
import { gameProgress, shotsLeft } from '../../src/core/rules.ts';
import type { GameMode, MatchConfig } from '../../src/core/types.ts';
import { Game } from '../../src/sim/game.ts';
import type { Terrain } from '../../src/sim/terrain.ts';
import {
  button, esc, fitCanvas, fmt, h, labFrame, numberInput, rafLoop, renderReadout, select, toggle,
} from './lab-ui.ts';

const DT = 1 / 60;
const MAX_ROWS = 400;

/** Colour families (unknown/new event types fall back to 'other'). */
const CATS: Record<string, { color: string; types: string[] }> = {
  flow: { color: '#6cc4ff', types: ['matchStart', 'roundStart', 'turnStart', 'turnEnd', 'turnSkip', 'matchOver'] },
  player: { color: '#7dffb0', types: ['weaponSelect', 'drive', 'fire', 'lastShot', 'utility'] },
  flight: { color: '#ffd36e', types: ['split', 'bounce', 'drill', 'lockOn', 'fizzle', 'outOfBounds'] },
  impact: { color: '#ff7a6b', types: ['explosion', 'damage', 'shieldUp', 'shieldBreak', 'lightning', 'singularity', 'beam', 'lava', 'quake'] },
  ground: { color: '#d2a679', types: ['dirtFall', 'mound', 'tankLanded', 'teleport'] },
  gravity: { color: '#c79bff', types: ['bodyImpact', 'slingshot'] },
  skill: { color: '#ffc457', types: ['skillShot', 'nearMiss'] },
  crate: { color: '#ff9fd2', types: ['crate'] },
};
const OTHER = '#b8c0cc';
const typeColor = (t: string): string => {
  for (const c of Object.values(CATS)) if (c.types.includes(t)) return c.color;
  return OTHER;
};
const KNOWN_TYPES = Object.values(CATS).flatMap(c => c.types);
const PLAYER_COLORS = ['#4aa3ff', '#ff6a5c'];

interface Row { seq: number; t: number; turn: number; type: string; ev: GameEvent }

/** Compact payload preview: numbers rounded, nested config summarised. */
function preview(ev: GameEvent): string {
  if (ev.type === 'matchStart') {
    const c = ev.config;
    return `mode=${c.mode} biome=${c.biome} seed=${c.seed} attract=${c.attract} ` +
      c.players.map(p => `${p.name}(${p.kind}/${p.difficulty})`).join(' vs ');
  }
  const parts: string[] = [];
  for (const [k, v] of Object.entries(ev)) {
    if (k === 'type') continue;
    let s: string;
    if (typeof v === 'number') s = Number.isInteger(v) ? String(v) : v.toFixed(1);
    else if (Array.isArray(v)) s = `[${v.map(x => (typeof x === 'number' && !Number.isInteger(x) ? x.toFixed(1) : String(x))).join(',')}]`;
    else if (v && typeof v === 'object') s = '{…}';
    else s = String(v);
    parts.push(`${k}=${s}`);
  }
  const out = parts.join(' ');
  return out.length > 150 ? `${out.slice(0, 147)}…` : out;
}

export function mount(el: HTMLElement): () => void {
  const f = labFrame(el, 'Events lab: a real headless game on the event bus',
    'A real Game instance plays CPU vs CPU (hard) with no renderer attached; every GameEvent it emits on game.events is captured, counted and colour-coded below.');

  // --- Sim ------------------------------------------------------------------------------
  const game = new Game();
  let modeSel: GameMode | 'alternate' = 'classic';
  let seed = 1234;
  let gamesPlayed = 0;
  let speed = 4;
  let paused = false;
  let autoRestart = true;
  let simTime = 0, updates = 0, evTotal = 0, simMs = 0;
  let seq = 0;
  const counts = new Map<string, number>();
  const rows: Row[] = [];
  const pending: Row[] = [];
  const hidden = new Set<string>(['drive']);
  let newEventsThisStep = 0;
  const rate: number[] = [];

  const unsubscribe = game.events.on(ev => {
    const r: Row = { seq: ++seq, t: simTime, turn: game.state.turn, type: ev.type, ev };
    rows.push(r);
    if (rows.length > 2000) rows.splice(0, rows.length - 2000);
    pending.push(r);
    counts.set(ev.type, (counts.get(ev.type) ?? 0) + 1);
    evTotal++;
    newEventsThisStep++;
  });

  const startMatch = (): void => {
    const mode: GameMode = modeSel === 'alternate' ? (gamesPlayed % 2 === 0 ? 'classic' : 'gravity') : modeSel;
    const config: MatchConfig = {
      players: [
        { name: 'Azure', kind: 'cpu', difficulty: 'hard' },
        { name: 'Blaze', kind: 'cpu', difficulty: 'hard' },
      ],
      mode, biome: 'random', crates: mode !== 'gravity', seed: (seed + gamesPlayed) >>> 0, attract: false,
    };
    simTime = 0;
    game.newMatch(config); // emits matchStart + roundStart synchronously into the subscription above
    gamesPlayed++;
  };

  const stepOnce = (): void => {
    game.update(DT);
    simTime += DT;
    updates++;
    const st = game.state;
    if (autoRestart && st.phase === 'matchOver' && st.phaseTime > 2.5) startMatch();
  };

  // --- Controls -----------------------------------------------------------------------------
  const modeS = select<GameMode | 'alternate'>('Mode', [['classic', 'classic'], ['gravity', 'gravity (Gravity Well)'], ['alternate', 'alternate']], modeSel, v => { modeSel = v; });
  const seedIn = numberInput('Seed', seed, v => { seed = v; });
  const speedS = select('Speed', [['0.25', '0.25×'], ['1', '1× (real time)'], ['2', '2×'], ['4', '4×'], ['8', '8×'], ['16', '16×'], ['32', '32×']], String(speed), v => { speed = Number(v); });
  const pauseBtn = button('Pause', () => setPaused(!paused));
  const stepBtn = button('Step 1/60 s', () => { setPaused(true); stepOnce(); });
  const nextBtn = button('Next event', () => {
    setPaused(true);
    newEventsThisStep = 0;
    for (let i = 0; i < 60 * 60 && newEventsThisStep === 0; i++) stepOnce();
  }, 'Run update(1/60) until at least one event is emitted');
  const restartBtn = button('New match', () => { gamesPlayed = 0; startMatch(); });
  const autoT = toggle('Auto-restart', autoRestart, v => { autoRestart = v; });
  const clearBtn = button('Clear log', () => { rows.length = 0; pending.length = 0; list.replaceChildren(); });
  f.controls.append(modeS.wrap, seedIn.wrap, restartBtn, speedS.wrap, pauseBtn, stepBtn, nextBtn, autoT.wrap, clearBtn);
  function setPaused(p: boolean): void {
    paused = p;
    pauseBtn.textContent = p ? 'Play' : 'Pause';
    pauseBtn.setAttribute('aria-pressed', String(p));
  }

  // --- Timeline (inside the stage, under the minimap) ------------------------------------------
  const chips = h('div', { style: 'display:flex;flex-wrap:wrap;gap:4px;margin:8px 0 6px;font-size:11px' });
  const list = h('div', {
    style: 'height:300px;overflow:auto;font:11.5px/1.5 var(--font-mono, ui-monospace, Consolas, monospace);' +
      'border:1px solid var(--stroke, rgba(255,255,255,.14));border-radius:8px;padding:4px 6px;background:rgba(0,0,0,.18)',
    role: 'log', 'aria-label': 'Event timeline (newest first)',
  });
  f.stage.append(chips, list);
  const chipEls = new Map<string, HTMLButtonElement>();

  const ensureChip = (type: string): void => {
    if (chipEls.has(type)) return;
    const c = typeColor(type);
    const b = h('button', { type: 'button', title: `Show/hide ${type}` });
    b.style.cssText = `font:inherit;cursor:pointer;border-radius:999px;padding:1px 8px;border:1px solid ${c};color:inherit;background:transparent`;
    b.addEventListener('click', () => {
      if (hidden.has(type)) hidden.delete(type); else hidden.add(type);
      paintChip(type);
      rebuildList();
    });
    chipEls.set(type, b);
    // Keep chips grouped by category order.
    const order = [...KNOWN_TYPES, ...[...chipEls.keys()].filter(t => !KNOWN_TYPES.includes(t)).sort()];
    const sorted = [...chipEls.keys()].sort((a, z) => order.indexOf(a) - order.indexOf(z));
    chips.replaceChildren(...sorted.map(t => chipEls.get(t)!));
    paintChip(type);
  };
  const paintChip = (type: string): void => {
    const b = chipEls.get(type)!;
    const c = typeColor(type);
    const off = hidden.has(type);
    b.style.background = off ? 'transparent' : `${c}33`;
    b.style.opacity = off ? '0.45' : '1';
    b.style.textDecoration = off ? 'line-through' : 'none';
    b.textContent = `${type} ${counts.get(type) ?? 0}`;
  };
  for (const t of KNOWN_TYPES) ensureChip(t);

  const rowEl = (r: Row): HTMLElement => {
    const c = typeColor(r.type);
    const d = h('div', { style: `display:flex;gap:8px;white-space:nowrap;border-left:3px solid ${c};padding-left:6px;margin:1px 0` });
    d.title = JSON.stringify(r.ev, (_k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v));
    d.innerHTML = `<span style="opacity:.55;min-width:5.2em;text-align:right">${r.t.toFixed(2)}s</span>` +
      `<span style="opacity:.55;min-width:3.2em">T${r.turn}</span>` +
      `<b style="color:${c};min-width:8.5em">${esc(r.type)}</b>` +
      `<span style="opacity:.85;overflow:hidden;text-overflow:ellipsis">${esc(preview(r.ev))}</span>`;
    return d;
  };
  function rebuildList(): void {
    const frag = document.createDocumentFragment();
    let k = 0;
    for (let i = rows.length - 1; i >= 0 && k < MAX_ROWS; i--) {
      if (hidden.has(rows[i].type)) continue;
      frag.append(rowEl(rows[i]));
      k++;
    }
    list.replaceChildren(frag);
  }
  function flush(): void {
    if (!pending.length) return;
    const frag = document.createDocumentFragment();
    for (let i = pending.length - 1; i >= 0; i--) {
      const r = pending[i];
      ensureChip(r.type);
      if (!hidden.has(r.type)) frag.append(rowEl(r)); // newest first
    }
    list.prepend(frag);
    while (list.childElementCount > MAX_ROWS) list.lastElementChild!.remove();
    for (const t of new Set(pending.map(r => r.type))) paintChip(t);
    pending.length = 0;
  }

  // --- Minimap (drawn from GameState only) ------------------------------------------------------
  const cv = f.canvas;
  const ctx = cv.getContext('2d')!;
  let silhouette = new Float32Array(0);
  let silhouetteFor: Terrain | null = null;
  let silhouetteVersion = -1;
  let silhouetteAge = 0;
  const fit = fitCanvas(cv, WORLD_W / WORLD_H, () => { silhouetteFor = null; }, 250);

  function refreshSilhouette(t: Terrain, dt: number): void {
    silhouetteAge += dt;
    const cols = Math.max(2, Math.floor(cv.width / 2));
    if (silhouetteFor === t && silhouette.length === cols && (t.version === silhouetteVersion || silhouetteAge < 0.1)) return;
    if (silhouette.length !== cols) silhouette = new Float32Array(cols);
    for (let i = 0; i < cols; i++) silhouette[i] = t.heightAt(((i + 0.5) / cols) * WORLD_W);
    silhouetteFor = t;
    silhouetteVersion = t.version;
    silhouetteAge = 0;
  }

  function drawMinimap(dt: number): void {
    const st = game.state;
    refreshSilhouette(st.terrain, dt);
    const sc = cv.width / WORLD_W, s = sc / fit.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const space = st.config.mode === 'gravity';
    const sky = ctx.createLinearGradient(0, 0, 0, cv.height);
    sky.addColorStop(0, space ? '#05040f' : '#11263f');
    sky.addColorStop(1, space ? '#1b1238' : '#3a5a7a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.setTransform(sc, 0, 0, sc, 0, 0);

    // Terrain silhouette (top surface per column; caves/overhangs are not shown).
    const cols = silhouette.length, cw = WORLD_W / cols;
    ctx.fillStyle = space ? '#5b4a7a' : '#8a6a46';
    ctx.beginPath();
    ctx.moveTo(0, WORLD_H);
    for (let i = 0; i < cols; i++) ctx.lineTo(i * cw + cw / 2, silhouette[i]);
    ctx.lineTo(WORLD_W, WORLD_H);
    ctx.closePath();
    ctx.fill();

    for (const b of st.bodies) {
      ctx.fillStyle = b.kind === 'blackHole' ? '#000' : b.kind === 'gasGiant' ? '#e0a860' : b.kind === 'moon' ? '#c9c9d4' : '#5fa8ff';
      ctx.strokeStyle = b.kind === 'blackHole' ? '#9b6dff' : 'rgba(255,255,255,.35)';
      ctx.lineWidth = 3 / s;
      ctx.beginPath(); ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    for (const c of st.crates) {
      ctx.fillStyle = '#ff9fd2';
      ctx.fillRect(c.x - 11, c.y - 22, 22, 22);
    }
    for (const hz of st.hazards) {
      ctx.fillStyle = 'rgba(255,140,80,.8)';
      ctx.beginPath(); ctx.arc(hz.x, hz.y, Math.max(8, Math.min(40, hz.radius)), 0, Math.PI * 2); ctx.fill();
    }
    st.tanks.forEach((t, i) => {
      ctx.fillStyle = PLAYER_COLORS[i];
      ctx.save();
      ctx.translate(t.x, t.y); ctx.rotate(t.tilt);
      ctx.fillRect(-38, -30, 76, 30);
      ctx.restore();
      if (i === st.activePlayer) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 3 / s;
        ctx.beginPath(); ctx.arc(t.x, t.y - 15, 60, 0, Math.PI * 2); ctx.stroke();
      }
    });
    ctx.fillStyle = '#fff';
    ctx.shadowColor = '#ffd36e';
    ctx.shadowBlur = 10;
    for (const p of st.projectiles) { ctx.beginPath(); ctx.arc(p.x, p.y, p.fragment ? 9 : 14, 0, Math.PI * 2); ctx.fill(); }
    ctx.shadowBlur = 0;

    // Wind arrow + phase label (screen space).
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const dpr = fit.dpr;
    ctx.font = `${11 * dpr}px ui-monospace, monospace`;
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(4 * dpr, 4 * dpr, 230 * dpr, 18 * dpr);
    ctx.fillStyle = '#fff';
    const w = st.wind;
    ctx.fillText(`${st.phase.padEnd(9)} turn ${st.turn}  wind ${w >= 0 ? '→' : '←'}${Math.abs(w).toFixed(1)}`, 9 * dpr, 17 * dpr);
    if (paused) {
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.fillText('PAUSED', cv.width - 60 * dpr, 17 * dpr);
    }
  }

  // --- Readout --------------------------------------------------------------------------------------
  function readout(): void {
    const st = game.state;
    const [a, b] = st.tanks;
    const names = st.config.players.map(p => p.name);
    const prog = gameProgress(st);
    const evRate = rate.length ? rate.reduce((x, y) => x + y, 0) / (rate.length * 0.25) : 0;
    renderReadout(f.readout, [
      'Match',
      ['mode / biome', `${st.config.mode} / ${st.biome}`],
      ['seed (game)', String(st.seed)],
      ['phase', `${st.phase} (${st.phaseTime.toFixed(1)} s)`],
      ['turn / active', `${st.turn} / ${names[st.activePlayer]}`],
      ['cpuThinking', String(st.cpuThinking)],
      ['wind / gravity', `${st.wind.toFixed(2)} / ${Math.round(st.gravity)}`],
      ['shots fired', `${prog.fired} / ${prog.total}`],
      'Score',
      [`${names[0]} (blue)`, `${a.score}  · ${shotsLeft(a)} left`],
      [`${names[1]} (red)`, `${b.score}  · ${shotsLeft(b)} left`],
      ['winner', st.phase === 'matchOver' ? (st.matchWinner === null ? 'draw' : names[st.matchWinner]) : '—'],
      'Live entities',
      ['projectiles', String(st.projectiles.length)],
      ['hazards', String(st.hazards.length)],
      ['crates', String(st.crates.length)],
      ['bodies', String(st.bodies.length)],
      'Driver',
      ['sim time', `${simTime.toFixed(2)} s`],
      ['update() calls', fmt(updates)],
      ['events total', fmt(evTotal)],
      ['events / s (wall)', fmt(evRate, 1)],
      ['sim cost / frame', `${fmt(simMs, 2)} ms`],
      ['games played', String(gamesPlayed)],
    ]);
  }

  // --- Loop ------------------------------------------------------------------------------------------
  startMatch();
  let owed = 0, readoutT = 0, rateT = 0, rateCount = 0;
  const stop = rafLoop(dt => {
    if (!f.visible()) return; // off-screen: the match is frozen until the lab scrolls back in
    const before = evTotal;
    if (!paused) {
      owed += speed;
      const t0 = performance.now();
      let n = 0;
      // Several fixed update(1/60) calls per animation frame (bounded so a slow frame cannot spiral).
      while (owed >= 1 && n < 64) { stepOnce(); owed -= 1; n++; }
      if (owed > 4) owed = 0;
      simMs = simMs * 0.9 + (performance.now() - t0) * 0.1;
    }
    rateCount += evTotal - before;
    rateT += dt;
    if (rateT >= 0.25) { rate.push(rateCount); if (rate.length > 8) rate.shift(); rateCount = 0; rateT = 0; }
    flush();
    drawMinimap(dt);
    readoutT -= dt;
    if (readoutT <= 0) { readoutT = 0.2; readout(); }
  });

  f.note.textContent = 'new Game() → newMatch({ players: 2 × cpu/hard, attract: false, mode, biome: "random", crates: true }) → update(1/60) × speed per frame; ' +
    'events arrive synchronously inside update(). Chips toggle event types (drive is hidden by default); hover a row for its full JSON payload. ' +
    'Event types the lab does not know yet (new features in flux) appear in grey automatically.';

  return () => {
    stop();
    unsubscribe();
    fit.dispose();
    game.events.clear();
    el.replaceChildren();
  };
}
