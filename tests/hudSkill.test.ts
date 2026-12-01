/** HUD skill-shot copy: the bonus chip's kinds label never cuts a name; it summarises extras as "+N more". */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { SkillKind } from '../src/core/types.ts';
import { skillKindsLabel, skillKindsShort } from '../src/ui/hud/skill.ts';

const ALL: SkillKind[] = ['bankShot', 'slingshot', 'orbit', 'slingshot', 'eventHorizon', 'longShot', 'slingshot'];

test('skillKindsLabel lists every distinct kind in display order with counts', () => {
  assert.equal(skillKindsLabel(ALL), 'Slingshot ×3 · Orbit · Event Horizon · Long Shot · Bank Shot');
  assert.equal(skillKindsLabel([]), '');
});

test('skillKindsShort keeps whole names and summarises the rest', () => {
  assert.equal(skillKindsShort(ALL, 2), 'Slingshot ×3 · Orbit +3 more');
  assert.equal(skillKindsShort(ALL, 1), 'Slingshot ×3 +4 more');
  assert.equal(skillKindsShort(ALL, 0), 'Slingshot ×3 +4 more', 'always shows at least one name');
  assert.equal(skillKindsShort(ALL, 5), skillKindsLabel(ALL), 'no suffix when everything fits');
  assert.equal(skillKindsShort(['orbit', 'longShot'], 3), 'Orbit · Long Shot');
  assert.equal(skillKindsShort([], 2), '');
});
