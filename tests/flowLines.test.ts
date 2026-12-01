import test from 'node:test';
import assert from 'node:assert/strict';
import { StreamlineBuilder, type BuildParams } from '../src/render/flowLines/build.ts';
import { prepareLines } from '../src/render/flowLines/lines.ts';
import { WORLD_H } from '../src/core/constants.ts';
import type { GravityBody } from '../src/core/types.ts';

/** Interspace black hole (src/sim/bodies.ts: BLACK_HOLE_MU x INTERSPACE_MU_SCALE). */
const BLACK_HOLE_MU = 2.4e7 * 1.15;

const PARAMS: BuildParams = { sepK: 1450, sepMin: 12, sepMax: 108, minLines: 7, dtest: 0.5, swirl: true };

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 4294967296; };
}

const planet: GravityBody = { id: 1, kind: 'planet', x: 700, y: 420, radius: 40, mu: 85 * 40 ** 3, seed: 3, ring: false, tilt: 0 };
const hole: GravityBody = { id: 2, kind: 'blackHole', x: 1300, y: 600, radius: 15, mu: BLACK_HOLE_MU, seed: 5, ring: false, tilt: 0 };

test('the sliced streamline build traces exactly the lines of the one-shot build', () => {
  const bodies = [planet, hole];
  const a = new StreamlineBuilder(bodies, null, PARAMS, 0, WORLD_H).build(rng(9));
  const it = new StreamlineBuilder(bodies, null, PARAMS, 0, WORLD_H).steps(rng(9));
  let yields = 0, r = it.next();
  for (; !r.done; r = it.next()) yields++;
  const b = r.value;
  assert.ok(yields > 20, `yields often enough to slice (${yields})`);
  assert.equal(b.length, a.length);
  for (let i = 0; i < a.length; i++) assert.deepEqual(b[i].pts, a[i].pts);
});

test('open line ends taper to zero opacity; ends on a body stay solid', () => {
  const bodies = [planet, hole];
  const raw = new StreamlineBuilder(bodies, null, PARAMS, 0, WORLD_H).build(rng(4));
  const lines = prepareLines(raw, bodies, true, rng(4));
  let open = 0;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    assert.ok(ln.fade[0] < 0.01, 'the far start of every line fades in');
    if (raw[i].end === 'body') assert.equal(ln.fade[ln.n - 1], 1);
    else { open++; assert.ok(ln.fade[ln.n - 1] < 0.01, 'an open end fades out'); }
    for (let k = 0; k < ln.n; k++) assert.ok(ln.fade[k] >= 0 && ln.fade[k] <= 1);
  }
  assert.ok(open > 0, 'the scene has open ends');
});

test('black-hole rays far from the horizon fall into the faint weights', () => {
  const bodies = [hole];
  const raw = new StreamlineBuilder(bodies, null, PARAMS, 0, WORLD_H).build(rng(2));
  const lines = prepareLines(raw, bodies, true, rng(2));
  let far = 0, near = 0, nearMax = 0;
  for (const ln of lines) {
    for (let k = 0; k < ln.n; k++) {
      const d = Math.hypot(ln.xy[k * 2] - hole.x, ln.xy[k * 2 + 1] - hole.y) / hole.radius;
      if (d > 12) { far++; assert.ok(ln.w[k] <= 0.21, `w ${ln.w[k].toFixed(3)} at ${d.toFixed(1)} radii`); }
      if (d > 4 && d < 5) { near++; nearMax = Math.max(nearMax, ln.w[k]); }
    }
  }
  assert.ok(far > 50 && near > 0, 'sampled both zones');
  assert.ok(nearMax > 0.4, `the vortex near the horizon stays bright (${nearMax.toFixed(2)})`);
});

test("a planet's own lines are not dimmed by a distant black hole", () => {
  const bodies = [planet, hole];
  const raw = new StreamlineBuilder(bodies, null, PARAMS, 0, WORLD_H).build(rng(6));
  const lines = prepareLines(raw, bodies, true, rng(6));
  let maxNearPlanet = 0;
  for (const ln of lines) {
    for (let k = 0; k < ln.n; k++) {
      const d = Math.hypot(ln.xy[k * 2] - planet.x, ln.xy[k * 2 + 1] - planet.y);
      if (d < planet.radius * 1.4) maxNearPlanet = Math.max(maxNearPlanet, ln.w[k]);
    }
  }
  assert.ok(maxNearPlanet > 0.6, `planet surface lines stay strong (${maxNearPlanet.toFixed(2)})`);
});
