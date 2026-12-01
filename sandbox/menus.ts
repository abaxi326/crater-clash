/**
 * Menus sandbox. URL params:
 *   screen=main|setup|pause|settings|help|matchOver   bg=<biome>   thumbs=0 (null previews)
 *   winner=0|1|draw   mode=cpu|duel   gmode=gravity (pause meta)   name1=..  name2=..   rm=1 (reduced motion)   shot=1 (hide sandbox chrome)
 *   events=0 (do not feed fake game events, so results fall back to damage dealt)
 */
import { Menus } from '../src/ui/menus.ts';
import type { MenuScreen, UiActions } from '../src/contracts.ts';
import { DEFAULT_SETTINGS, type Settings } from '../src/core/settings.ts';
import type { BiomeId } from '../src/core/biomes.ts';
import type { GameState, PlayerIndex, SkillKind } from '../src/core/types.ts';
import { WEAPON_ORDER, type WeaponId } from '../src/core/weapons.ts';
import { fakeThumbnail, startFakeScene } from './menus/fakeScene.ts';

const q = new URLSearchParams(location.search);
const logEl = document.getElementById('log')!;
const lines: string[] = [];
const log = (m: string): void => {
  lines.push(m);
  if (lines.length > 8) lines.shift();
  logEl.textContent = lines.join('\n');
  console.log('[menus]', m);
};
if (q.get('shot') === '1') document.body.classList.add('shot');
if (q.get('rm') === '1') document.documentElement.classList.add('reduced-motion');

startFakeScene(document.getElementById('bg') as HTMLCanvasElement, (q.get('bg') as BiomeId) || 'dunes');

let settings: Settings = { ...DEFAULT_SETTINGS };
const mode = q.get('mode') === 'duel' ? 'duel' : 'cpu';
const winnerParam = q.get('winner');
const winner: PlayerIndex | null = winnerParam === 'draw' ? null : winnerParam === '1' ? 1 : 0;

const SCORES: Record<'0' | '1' | 'draw', [number, number]> = { '0': [412, 287], '1': [264, 391], draw: [318, 318] };
const scores = SCORES[winner === null ? 'draw' : winner === 0 ? '0' : '1'];

function fakeState(): GameState {
  const tank = (i: PlayerIndex, score: number, shots: number, hits: number) => ({
    index: i, score, damageTaken: scores[i === 0 ? 1 : 0], shield: 0, alive: true,
    stats: {
      damageDealt: Math.round(score * 0.86), shots, hits,
      // ?skill=0 leaves the sim stats empty so the results fall back to the tracked skillShot events.
      skillPoints: q.get('skill') === '0' ? 0 : i === 0 ? 46 : 12,
      bestShot: q.get('skill') === '0' ? null : i === 0 ? { points: 28, kinds: ['slingshot', 'orbit'] } : { points: 12, kinds: ['longShot'] },
    },
    // Mid-game arsenal for the pause screen: the last few weapons are still unfired.
    ammo: Object.fromEntries(WEAPON_ORDER.map((id, k) => [id, k >= 12 + i ? 1 : 0])) as Record<WeaponId, number>,
  });
  return {
    config: {
      players: [
        { name: q.get('name1') ?? settings.playerName, kind: 'human', difficulty: 'normal' },
        { name: q.get('name2') ?? (mode === 'cpu' ? 'CPU' : 'Player 2'), kind: mode === 'cpu' ? 'cpu' : 'human', difficulty: 'normal' },
      ],
      mode: q.get('gmode') === 'gravity' ? 'gravity' : 'classic', biome: 'random', crates: true, seed: 1, attract: false,
    },
    phase: 'matchOver', phaseTime: 0, paused: false,
    round: 1, turn: 34, activePlayer: 1,
    biome: 'dunes', seed: 1, wind: 3, gravity: 520,
    tanks: [tank(0, scores[0], 17, 12), tank(1, scores[1], 18, 10)],
    projectiles: [], hazards: [], crates: [],
    matchWinner: winner, cpuThinking: false, nextId: 1,
  } as unknown as GameState;
}

/** Fake event stream so the results screen can derive each player's best single shot. */
function feedEvents(m: Menus, st: GameState): void {
  if (q.get('events') === '0') return;
  m.handleEvent({ type: 'matchStart', config: st.config }, st);
  const shots: [PlayerIndex, number[]][] = [[0, [48, 22]], [1, [61]], [0, [95]], [1, [30, 14, 9]], [0, [0]], [1, [72]]];
  for (const [p, hits] of shots) {
    m.handleEvent({ type: 'fire', player: p, weapon: 'ember', x: 0, y: 0, angle: 45, power: 60 }, st);
    for (const amount of hits) {
      if (amount) m.handleEvent({ type: 'damage', target: p === 0 ? 1 : 0, amount, absorbed: 0, x: 0, y: 0, weapon: 'ember', direct: false, by: p, scorer: p, scoreAfter: 0 }, st);
      // Gravity games: some shots are trick shots (one skillShot per damage instance, like the sim).
      if (amount && st.config.mode === 'gravity' && amount >= 48) {
        const kinds: SkillKind[] = p === 0 ? ['slingshot', 'orbit'] : ['eventHorizon'];
        const bonus = p === 0 ? 1 : 0.4;
        m.handleEvent({ type: 'skillShot', player: p, kinds, bonus, points: Math.round(amount * bonus), x: 0, y: 0 }, st);
      }
    }
    m.handleEvent({ type: 'turnEnd', player: p }, st);
  }
}

let menus: Menus;
const actions: UiActions = {
  startMatch: c => { log(`startMatch ${JSON.stringify({ ...c, players: c.players.map(p => `${p.name}/${p.kind}/${p.difficulty}`) })}`); menus.show('none'); },
  rematch: () => { log('rematch'); menus.show('none'); },
  quitToMenu: () => { log('quitToMenu'); menus.show('main'); },
  pause: () => log('pause'),
  resume: () => { log('resume'); menus.show('none'); },
  applySettings: s => {
    settings = s;
    document.documentElement.classList.toggle('reduced-motion', s.reducedMotion);
    log(`applySettings ${JSON.stringify(s)}`);
  },
  getSettings: () => settings,
  uiSound: s => { if (s !== 'hover') log(`ui:${s}`); },
  thumbnail: (b, w, h) => (q.get('thumbs') === '0' ? null : fakeThumbnail(b, w, h)),
};

menus = new Menus(actions);
menus.mount(document.getElementById('overlay')!);

const state = fakeState();
feedEvents(menus, state);
const screens: MenuScreen[] = ['main', 'setup', 'pause', 'settings', 'help', 'matchOver', 'none'];
const bar = document.getElementById('bar')!;
for (const s of screens) {
  const b = document.createElement('button');
  b.textContent = s;
  b.onclick = () => menus.show(s, state);
  bar.append(b);
}

let last = performance.now();
const loop = (t: number): void => {
  menus.update(Math.min(0.1, (t - last) / 1000), state);
  last = t;
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);

const start = (q.get('screen') as MenuScreen) || 'main';
menus.show(start, state);

// Hooks for the screenshot harness.
Object.assign(window, { __menus: menus, __state: state, __actions: actions });
