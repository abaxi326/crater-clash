/** Weapon picker and setup copy for dealt arsenals: card lists, column counts, layout previews. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TERRAIN_LAYOUTS } from '../src/core/layouts.ts';
import { ALL_WEAPON_IDS, GRAVITY_WEAPON_ORDER, WEAPON_ORDER, dealArsenal, startingAmmo } from '../src/core/weapons.ts';
import { pickerColumns, pickerWeapons } from '../src/ui/hud/picker.ts';
import { layoutArt } from '../src/ui/menus/layoutArt.ts';

test('pickerWeapons lists only the dealt weapons, in display order', () => {
  const dealt = dealArsenal('classic', 15, 42);
  const tank = { ammo: startingAmmo('classic', dealt) };
  assert.deepEqual(pickerWeapons(tank, 'classic', dealt), WEAPON_ORDER.filter(id => dealt.includes(id)));
  assert.equal(pickerWeapons(tank, 'classic', dealt).length, 15);
});

test('pickerWeapons adds a crate bonus outside the deal and falls back to the whole arsenal', () => {
  const dealt = dealArsenal('classic', 10, 7);
  const extra = WEAPON_ORDER.find(id => !dealt.includes(id))!;
  const ammo = startingAmmo('classic', dealt);
  ammo[extra] = 1;
  const list = pickerWeapons({ ammo }, 'classic', dealt);
  assert.equal(list.length, 11);
  assert.ok(list.includes(extra));
  assert.deepEqual(pickerWeapons({ ammo: startingAmmo('gravity') }, 'gravity'), [...GRAVITY_WEAPON_ORDER]);
  assert.deepEqual(pickerWeapons({ ammo: startingAmmo('gravity') }, 'gravity', []), [...GRAVITY_WEAPON_ORDER]);
});

test('pickerColumns fills rows evenly for every deal size', () => {
  assert.equal(pickerColumns(10), 5);
  assert.equal(pickerColumns(15), 5);
  assert.equal(pickerColumns(24), 6);
  assert.equal(pickerColumns(25), 6);
  for (let n = 1; n <= ALL_WEAPON_IDS.length + 2; n++) assert.ok(pickerColumns(n) >= 1 && pickerColumns(n) <= 6);
});

test('layoutArt renders an SVG for every layout and Random, with unique gradient ids', () => {
  const ids = new Set<string>();
  for (const l of [...TERRAIN_LAYOUTS, 'random' as const]) {
    const svg = layoutArt(l);
    assert.match(svg, /^<svg class="mn-layart"/);
    assert.doesNotMatch(svg, /NaN|undefined/);
    const id = /id="([^"]+)-s"/.exec(svg)?.[1];
    assert.ok(id && !ids.has(id));
    ids.add(id);
  }
});
