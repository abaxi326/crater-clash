/**
 * Skill-shot copy shared by the HUD card chip, the results screen and How to Play.
 */
import {
  BANK_SHOT_BONUS, EVENT_HORIZON_BONUS, LONG_SHOT_BONUS, ORBIT_BONUS, SKILL_BONUS_CAP, SLINGSHOT_BONUS, SLINGSHOT_MAX,
} from '../../core/constants.ts';
import type { SkillKind } from '../../core/types.ts';
import { UI_ICONS, type UiIconName } from '../icons.ts';

export const SKILL_KIND_ORDER: readonly SkillKind[] = ['slingshot', 'orbit', 'eventHorizon', 'longShot', 'bankShot'];

export const SKILL_KIND_NAME: Record<SkillKind, string> = {
  slingshot: 'Slingshot',
  orbit: 'Orbit',
  eventHorizon: 'Event Horizon',
  longShot: 'Long Shot',
  bankShot: 'Bank Shot',
};

export const SKILL_KIND_ICON: Record<SkillKind, UiIconName> = {
  slingshot: 'slingshot',
  orbit: 'orbit',
  eventHorizon: 'blackhole',
  longShot: 'longShot',
  bankShot: 'bankShot',
};

export const skillIcon = (k: SkillKind): string => UI_ICONS[SKILL_KIND_ICON[k]];

/** Distinct kinds in display order with their counts (a kind may repeat, e.g. one slingshot per body). */
export function skillKindCounts(kinds: readonly SkillKind[]): { kind: SkillKind; count: number }[] {
  const out: { kind: SkillKind; count: number }[] = [];
  for (const kind of SKILL_KIND_ORDER) {
    const count = kinds.reduce((n, k) => n + (k === kind ? 1 : 0), 0);
    if (count) out.push({ kind, count });
  }
  return out;
}

/** "SLINGSHOT ×2 · ORBIT" style label (title case; CSS uppercases where wanted). */
export function skillKindsLabel(kinds: readonly SkillKind[]): string {
  return skillKindsShort(kinds, Infinity);
}

/**
 * The same label limited to the first `maxNames` distinct kinds (at least one), the rest summarised as
 * "+N more", so a narrow chip never has to cut a name mid-word: "Slingshot ×3 · Orbit +3 more".
 */
export function skillKindsShort(kinds: readonly SkillKind[], maxNames: number): string {
  const counts = skillKindCounts(kinds);
  const shown = counts.slice(0, Math.max(1, maxNames));
  const label = shown.map(({ kind, count }) => SKILL_KIND_NAME[kind] + (count > 1 ? ` ×${count}` : '')).join(' · ');
  const rest = counts.length - shown.length;
  return rest > 0 ? `${label} +${rest} more` : label;
}

const OTHER_BONUS: Record<Exclude<SkillKind, 'slingshot'>, number> = {
  orbit: ORBIT_BONUS,
  eventHorizon: EVENT_HORIZON_BONUS,
  longShot: LONG_SHOT_BONUS,
  bankShot: BANK_SHOT_BONUS,
};

/**
 * The event's kinds with slingshots repeated once per body. If the sim already repeats them, they are kept;
 * if it lists 'slingshot' once, the count is recovered from the (uncapped) bonus fraction.
 */
export function expandKinds(kinds: readonly SkillKind[], bonus: number): SkillKind[] {
  const out = [...kinds];
  const slings = kinds.filter(k => k === 'slingshot').length;
  if (slings !== 1 || bonus >= SKILL_BONUS_CAP - 1e-6) return out;
  let rest = bonus;
  for (const k of kinds) if (k !== 'slingshot') rest -= OTHER_BONUS[k];
  const n = Math.max(1, Math.min(SLINGSHOT_MAX, Math.round(rest / SLINGSHOT_BONUS)));
  for (let i = 1; i < n; i++) out.push('slingshot');
  return out;
}
