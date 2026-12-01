/** Score-mode rule helpers shared by the simulation, UI and renderers. */
import { WEAR_FULL_DAMAGE } from './constants.ts';
import type { GameState, PlayerIndex, TankState } from './types.ts';
import { ALL_WEAPON_IDS, arsenalFor, type WeaponId } from './weapons.ts';
import type { GameMode } from './types.ts';

/** Shots this tank can still fire this game. */
export function shotsLeft(tank: Pick<TankState, 'ammo'>): number {
  let n = 0;
  for (const id of ALL_WEAPON_IDS) n += Math.max(0, tank.ammo[id] ?? 0);
  return n;
}

/** Weapons with at least one shot left, in the mode's display order (extra bonus weapons appended). */
export function availableWeapons(tank: Pick<TankState, 'ammo'>, mode: GameMode = 'classic'): WeaponId[] {
  const order = arsenalFor(mode);
  const extra = ALL_WEAPON_IDS.filter(id => !order.includes(id));
  return [...order, ...extra].filter(id => (tank.ammo[id] ?? 0) > 0);
}

/** Cosmetic battle wear in [0, 1] from damage taken (tanks are never destroyed). */
export function tankWear(tank: Pick<TankState, 'damageTaken'>): number {
  return Math.max(0, Math.min(1, tank.damageTaken / WEAR_FULL_DAMAGE));
}

/** The player with the higher score, or null when tied. */
export function leader(state: Pick<GameState, 'tanks'>): PlayerIndex | null {
  const [a, b] = state.tanks;
  return a.score === b.score ? null : a.score > b.score ? 0 : 1;
}

/** Turn progress for displays such as "TURN 9 / 34": shots fired so far and the game's total. */
export function gameProgress(state: Pick<GameState, 'tanks'>): { fired: number; total: number } {
  const [a, b] = state.tanks;
  const fired = a.stats.shots + b.stats.shots;
  return { fired, total: fired + shotsLeft(a) + shotsLeft(b) };
}
