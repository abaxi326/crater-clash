/** Floating-text layout (src/render/fx/layout.ts): stacking never eases into an overlap, reserves slam growth, slides when blocked. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { GAP, OVERLAP_ALLOW, TextLayout, type Liftable } from '../src/render/fx/layout.ts';

interface Box { ref: Liftable; cx: number; cy: number; hw: number; hh: number }
const box = (cx: number, cy: number, hw: number, hh: number): Box => ({ ref: { lift: 0 }, cx, cy, hw, hh });
/** Vertical ink overlap (world units) of two boxes as drawn (positive = overlapping). */
const overlap = (a: Box, b: Box): number => {
  const ax = a.cx + (a.ref.shift ?? 0), bx = b.cx + (b.ref.shift ?? 0);
  if (Math.abs(ax - bx) >= a.hw + b.hw) return -Infinity;
  const at = a.cy - a.hh - a.ref.lift, ab = a.cy + a.hh - a.ref.lift;
  const bt = b.cy - b.hh - b.ref.lift, bb = b.cy + b.hh - b.ref.lift;
  return Math.min(ab, bb) - Math.max(at, bt);
};
const DT = 1 / 60;

test('a label that arrives under a placed callout never overlaps it, not even on its first frame', () => {
  const lay = new TextLayout();
  const callout = box(500, 300, 200, 70);
  const popup = box(500, 340, 90, 60);
  // The callout is alone for a while (lift 0).
  for (let f = 0; f < 30; f++) {
    lay.begin();
    lay.add(callout.ref, callout.cx, callout.cy, callout.hw, callout.hh, f === 0, 2, true);
    lay.solve(DT, -1000);
  }
  assert.equal(callout.ref.lift, 0);
  // The popup appears under it: same frame, the callout clears it (within the allowance).
  for (let f = 0; f < 40; f++) {
    lay.begin();
    lay.add(popup.ref, popup.cx, popup.cy, popup.hw, popup.hh, f === 0, 0);
    lay.add(callout.ref, callout.cx, callout.cy, callout.hw, callout.hh, false, 2, true);
    lay.solve(DT, -1000);
    assert.ok(overlap(callout, popup) <= OVERLAP_ALLOW - GAP + 1e-6, `frame ${f}: overlap ${overlap(callout, popup)}`);
  }
  assert.equal(callout.ref.shift ?? 0, 0, 'room above: the callout stays in place');
});

test('slam growth is reserved and the label above settles back down smoothly', () => {
  const lay = new TextLayout();
  const popup = box(500, 400, 90, 50);
  const label = box(500, 360, 60, 15);
  let prev = Infinity;
  const lifts: number[] = [];
  for (let f = 0; f < 60; f++) {
    const grow = 50 * 0.9 * Math.exp(-7 * Math.min(1, f * DT / 0.5));
    lay.begin();
    lay.add(popup.ref, popup.cx, popup.cy, popup.hw, popup.hh, f === 0, 0, false, grow);
    lay.add(label.ref, label.cx, label.cy, label.hw, label.hh, f === 0, 1);
    lay.solve(DT, -1000);
    // The label clears the popup's reserve (its peak ink) every frame.
    const reserveTop = popup.cy - popup.hh - grow;
    assert.ok(label.cy + label.hh - label.ref.lift <= reserveTop - GAP + OVERLAP_ALLOW + 1e-6, `frame ${f}`);
    assert.ok(label.ref.lift <= prev + 1e-6, 'never jumps back up while the slam decays');
    prev = label.ref.lift;
    lifts.push(label.ref.lift);
  }
  // Eased, not snapped: the descent is spread over several frames.
  const steps = lifts.slice(1).map((l, i) => lifts[i] - l).filter(d => d > 0.5);
  assert.ok(steps.length >= 5, `descent took ${steps.length} frames`);
});

test('a callout with no room above slides beside the label it would cover and stays there', () => {
  const lay = new TextLayout();
  const popup = box(900, 200, 90, 60);
  const callout = box(900, 120, 200, 70);
  const viewTop = 30;
  const frame = (f: number, top: number): void => {
    lay.begin();
    lay.add(popup.ref, popup.cx, popup.cy, popup.hw, popup.hh, f === 0, 0);
    lay.add(callout.ref, callout.cx, callout.cy, callout.hw, callout.hh, f === 0, 2, true);
    lay.solve(DT, top, 0, 1600);
  };
  for (let f = 0; f < 30; f++) {
    frame(f, viewTop);
    assert.ok(overlap(callout, popup) < 0, `frame ${f}: overlap ${overlap(callout, popup)}`);
    assert.ok(callout.cy - callout.hh - callout.ref.lift >= viewTop, 'below the top limit');
  }
  const shift = callout.ref.shift ?? 0;
  assert.ok(Math.abs(shift) >= popup.hw + callout.hw + GAP - 1e-6, `slid ${shift}`);
  // Room appears above (camera moved): the callout keeps its side spot instead of flip-flopping.
  for (let f = 30; f < 60; f++) frame(f, -1000);
  assert.equal(callout.ref.shift, shift);
});

test('transient slam growth alone never makes a callout slide', () => {
  const lay = new TextLayout();
  const popup = box(900, 300, 90, 40);
  const callout = box(900, 200, 200, 60);
  // Settled it needs lift 4 and the top limit allows 14; the slam reserves need about 60 (they poke above).
  for (let f = 0; f < 40; f++) {
    const grow = 40 * 0.9 * Math.exp(-7 * Math.min(1, f * DT / 0.5));
    lay.begin();
    lay.add(popup.ref, popup.cx, popup.cy, popup.hw, popup.hh, f === 0, 0, false, grow);
    lay.add(callout.ref, callout.cx, callout.cy, callout.hw, callout.hh, f === 0, 2, true, 60 * 0.7, 30 * 0.7);
    lay.solve(DT, 120, 0, 1600);
    assert.equal(callout.ref.shift ?? 0, 0, `frame ${f}`);
  }
});
