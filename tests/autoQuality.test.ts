import test from 'node:test';
import assert from 'node:assert/strict';
import { AutoQuality } from '../src/render/core/autoQuality.ts';

/**
 * Drives the governor with a synthetic frame source. `tierDt(tier, t)` gives the frame interval
 * on a tier (0 = low ... 2 = high) at time t; returns every step taken with its time.
 */
function run(seconds: number, startTier: number, tierDt: (tier: number, t: number) => number, workMs = 2, tiers = 3) {
  const q = new AutoQuality();
  const steps: { t: number; step: number; tier: number }[] = [];
  let tier = startTier, t = 0;
  while (t < seconds) {
    const dt = tierDt(tier, t);
    t += dt;
    q.addWork(workMs);
    const s = q.frame(dt, tier > 0, tier < tiers - 1);
    if (s) { tier += s; steps.push({ t, step: s, tier }); }
  }
  return { steps, tier };
}

/** Deterministic +-15% jitter around a base interval. */
const jitter = (base: number) => { let k = 7; return () => { k = (k * 16807) % 2147483647; return base * (0.85 + 0.3 * (k / 2147483647)); }; };

test('a GPU-bound session at a steady 20 fps steps down from its first frames', () => {
  // Each lower tier renders faster: high 20 fps, medium 30, low 45.
  const dts = [1 / 45, 1 / 30, 1 / 20];
  const { steps } = run(60, 2, tier => dts[tier]);
  assert.ok(steps.length >= 1, 'stepped down');
  assert.equal(steps[0].step, -1);
  assert.ok(steps[0].t < 8, `first step down at ${steps[0].t.toFixed(1)} s`);
  // Probing back up from the 45 fps tier fails (30 fps again) and stops after two tries.
  assert.ok(steps.filter(s => s.step === 1).length <= 2, JSON.stringify(steps));
  assert.equal(steps[steps.length - 1].tier, 0);
  assert.ok(steps[steps.length - 1].t < 50, JSON.stringify(steps));
});

test('steady slow frames with jitter step down too', () => {
  const j = jitter(0.05);
  const { steps } = run(30, 2, () => j());
  assert.ok(steps.length >= 1 && steps[0].step === -1 && steps[0].t < 8, JSON.stringify(steps));
});

test('a 30 Hz cap that no tier changes is restored once and then left alone', () => {
  const { steps, tier } = run(90, 2, () => 1 / 30);
  assert.deepEqual(steps.map(s => s.step), [-1, 1], JSON.stringify(steps));
  assert.equal(tier, 2);
});

test('a steady 20 fps on the lowest reachable tier never requests an upgrade', () => {
  const { steps } = run(60, 0, () => 0.05, 2, 3);
  assert.equal(steps.length, 0, JSON.stringify(steps));
});

test('a smooth 60 fps session stays put', () => {
  const { steps } = run(40, 2, () => 1 / 60);
  assert.equal(steps.length, 0);
});

test('a drop from 60 to 20 fps still steps down quickly', () => {
  const { steps } = run(40, 2, (tier, t) => (t < 10 || tier < 2 ? 1 / 60 : 0.05));
  assert.ok(steps.length >= 1 && steps[0].step === -1 && steps[0].t < 16, JSON.stringify(steps));
});
