/**
 * Audio live harness: the real simulation (flat scenario, no renderer) driving the AudioEngine, so every
 * weapon's real event stream is voiced exactly as in a game. window.__live(weapons, opts) fires the listed
 * weapons in turn (both players) and reports events seen, live loops, voice-group maxima and the peak.
 * Vite full reloads are redirected while a run is in progress, so other edits cannot cut a run short.
 */
import { AudioEngine } from '../src/audio/audio.ts';
import type { WindSetting } from '../src/core/types.ts';
import type { WeaponId } from '../src/core/weapons.ts';
import { flatScenario } from '../src/sim/scenario.ts';

const audio = new AudioEngine();
const w = window as unknown as Record<string, unknown>;
const wait = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));

interface LiveOptions {
  mode?: 'classic' | 'gravity';
  windSetting?: WindSetting;
  wind?: number;
  power?: number;
  /** Real-time budget for the whole run (ms). */
  budget?: number;
}

async function live(list: WeaponId[], o: LiveOptions = {}): Promise<Record<string, unknown>> {
  w.__pin = true;
  audio.unlock();
  audio.setVolumes(0.8, 0.9, 0.45);
  const g = flatScenario({ mode: o.mode ?? 'classic', windSetting: o.windSetting, wind: o.wind ?? 0, seed: 11 });
  const seen: Record<string, number> = {};
  const off = g.events.on(e => {
    seen[e.type] = (seen[e.type] ?? 0) + 1;
    audio.handleEvent(e, g.state);
  });
  const loops = new Set<string>();
  const groups: Record<string, number> = {};
  let peak = 0, voices = 0;
  let last = performance.now();
  let running = true;
  const frame = (): void => {
    if (!running) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    g.update(dt);
    audio.update(dt, g.state, 1);
    const d = audio.debug();
    peak = Math.max(peak, d.peak);
    voices = Math.max(voices, d.voices);
    for (const n of d.loopNames) loops.add(n);
    for (const [k, n] of Object.entries(d.groups)) groups[k] = Math.max(groups[k] ?? 0, n);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const todo = list.slice();
  const fired: string[] = [];
  const t0 = performance.now();
  const budget = o.budget ?? 60000;
  while (todo.length && performance.now() - t0 < budget) {
    for (let i = 0; i < 200 && g.state.phase !== 'aiming'; i++) await wait(50);
    const st = g.state;
    if (st.phase !== 'aiming') break;
    const p = st.activePlayer;
    const t = st.tanks[p];
    const id = todo.find(k => (t.ammo[k] ?? 0) > 0);
    if (!id) break;
    t.weapon = id;
    t.angle = p === 0 ? 52 : 128;
    t.power = o.power ?? 70;
    if (g.fire()) {
      fired.push(`${id}@${p}`);
      if (!(st.tanks[1 - p].ammo[id] > 0)) todo.splice(todo.indexOf(id), 1);
    }
    await wait(300);
  }
  for (let i = 0; i < 200 && g.state.phase !== 'aiming' && g.state.phase !== 'matchOver'; i++) await wait(50);
  await wait(1500);
  running = false;
  off();
  const end = audio.debug();
  w.__pin = false;
  return { fired, seen, loops: [...loops], groups, peak: +peak.toFixed(3), voices, wind: g.state.wind, end: end.loopNames };
}

w.__audio = audio;
w.__live = live;
w.__pin = false;
(document.getElementById('msg') as HTMLElement).textContent = 'ready: window.__live([...weapons], { mode, windSetting })';
if (import.meta.hot) {
  import.meta.hot.on('vite:beforeFullReload', (payload: { path?: string }) => {
    if (w.__pin) payload.path = '/__audio-live-pinned__.html';
  });
}
