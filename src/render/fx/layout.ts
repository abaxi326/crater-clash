/**
 * Floating-text layout: score popups, DIRECT HIT / BLOCKED labels, skill callouts, SO CLOSE and
 * impact tags can pile up on the same spot (multi-hit weapons, a hit plus its trick-shot callout,
 * both tanks hit at once). Every frame the labels are stacked upward: the lowest label keeps its
 * place and each label above it is lifted just enough to clear the ones already placed. Lifts ease
 * toward their targets so labels glide instead of jumping (a label's first frame snaps in place), but
 * a label never eases INTO an overlap: when something arrives (or grows) under a placed label, the
 * label moves up at once to clear it (within OVERLAP_ALLOW) and only settling back down is eased.
 * Callers also register labels that are about to appear (pending) and reserve a label's peak size
 * while it slams in, so the stack makes room before anything would collide.
 *
 * Each label has a settled box (its ink at rest) and a reserve box (the settled box grown by what a
 * slam-in can still reach); stacking uses the reserve box, so a slam never overlaps its neighbours.
 * Lifted labels stay below the top limit (view top + HUD band). A label that may slide (skill
 * callouts) and has no room above for its settled box moves sideways beside the labels it would
 * cover instead (the nearest spot that fits); it keeps a side position while that still fits, so it
 * never flip-flops. Transient slam growth alone never causes a slide.
 */
export interface Liftable {
  /** Current extra upward offset (world units), eased toward the solved target. */
  lift: number;
  /** Current sideways offset (world units) of a label added with slide = true. */
  shift?: number;
}

interface Item {
  ref: Liftable | null;
  cx: number;
  /** Reserve box: centre y before lifting and half height (stacking). */
  cy: number;
  hh: number;
  /** Settled box (slide decisions). */
  bcy: number;
  bhh: number;
  hw: number;
  /** This frame's lift once solved (labels above stack on it). */
  target: number;
  /** This frame's sideways offset once solved. */
  dx: number;
  fresh: boolean;
  rank: number;
  slide: boolean;
}

export const GAP = 4;
/** World units of ink overlap tolerated while a label moves up to clear one below (less than GAP: never visible). */
export const OVERLAP_ALLOW = 2;
/** Margin (world units) kept from the top limit and the view sides. */
const EDGE = 6;
const MAX = 32;

/** Lower ranks are placed first (they keep their spot); within a rank the lowest label goes first. */
const byRank = (a: Item, b: Item): number => (a.rank - b.rank) || ((b.cy + b.hh) - (a.cy + a.hh));

export class TextLayout {
  private readonly pool: Item[] = [];
  private readonly list: Item[] = [];
  private readonly cand: number[] = [];

  constructor() {
    for (let i = 0; i < MAX; i++) {
      this.pool.push({ ref: null, cx: 0, cy: 0, hh: 0, bcy: 0, bhh: 0, hw: 0, target: 0, dx: 0, fresh: false, rank: 0, slide: false });
    }
  }

  begin(): void {
    this.list.length = 0;
  }

  /**
   * Adds a label (centre before lift, half extents of its visible ink). fresh = first visible frame.
   * rank orders the stack: 0 score popups (stay by their tank), 1 other labels, 2 skill callouts (on top).
   * slide = the label may move sideways when there is no room above (its ref.shift is then maintained).
   * grow = extra half height the reserve box adds above (and growDown below) while a slam is live.
   */
  add(ref: Liftable, cx: number, cy: number, hw: number, hh: number, fresh: boolean, rank: number, slide = false,
    grow = 0, growDown = grow): void {
    if (this.list.length >= MAX || hw <= 0 || hh <= 0) return;
    const it = this.pool[this.list.length];
    const up = Math.max(0, grow), down = Math.max(0, growDown);
    it.ref = ref; it.cx = cx; it.bcy = cy; it.bhh = hh; it.cy = cy + (down - up) / 2; it.hh = hh + (up + down) / 2;
    it.hw = hw; it.target = 0; it.dx = 0;
    it.fresh = fresh; it.rank = rank; it.slide = slide;
    this.list.push(it);
  }

  /** Least lift that clears the labels placed before index i, with the label centred at x (reserve or settled boxes). */
  private stackLift(i: number, x: number, settled = false): number {
    const list = this.list, it = list[i];
    const cy = settled ? it.bcy : it.cy, hh = settled ? it.bhh : it.hh;
    let L = 0;
    for (let pass = 0; pass < 12; pass++) {
      let moved = false;
      for (let j = 0; j < i; j++) {
        const o = list[j];
        if (Math.abs(x - (o.cx + o.dx)) >= it.hw + o.hw) continue;
        const ocy = settled ? o.bcy : o.cy, ohh = settled ? o.bhh : o.hh;
        const top = ocy - ohh - o.target, bottom = ocy + ohh - o.target;
        const myTop = cy - hh - L, myBottom = cy + hh - L;
        if (myBottom > top - GAP && myTop < bottom + GAP) {
          L = cy + hh - (top - GAP);
          moved = true;
        }
      }
      if (!moved) break;
    }
    return L;
  }

  /**
   * Solves the stack and eases every label's lift (and shift). viewTop = top limit (view top plus
   * the HUD band); viewLeft/viewRight bound sideways slides.
   */
  solve(dt: number, viewTop: number, viewLeft = -Infinity, viewRight = Infinity): void {
    const list = this.list;
    if (list.length > 1) list.sort(byRank);
    const ease = Math.min(1, dt * 12);
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const r = it.ref!;
      // Top limit for the settled box (a slam may poke above it briefly rather than overlap below).
      const maxL = Math.max(0, it.bcy - it.bhh - viewTop - EDGE);
      let dx = 0;
      let L = this.stackLift(i, it.cx);
      if (it.slide) {
        const cur = it.fresh ? 0 : (r.shift ?? 0);
        const lo = viewLeft + it.hw + EDGE - it.cx, hi = viewRight - it.hw - EDGE - it.cx;
        // Candidate offsets: in place, where it is now, and flush beside every label placed so far.
        const cand = this.cand;
        cand.length = 0;
        cand.push(0, cur);
        for (let j = 0; j < i; j++) {
          const o = list[j], ox = o.cx + o.dx - it.cx, w = o.hw + it.hw + GAP;
          cand.push(ox - w, ox + w);
        }
        // Prefer a spot where the settled label fits under the top limit, then the smallest move from
        // where it is now (in place wins ties).
        let best = Infinity;
        for (const c of cand) {
          if (lo <= hi && (c < lo - 0.5 || c > hi + 0.5)) continue;
          const l = this.stackLift(i, it.cx + c, true);
          const cost = (l > maxL ? 1e6 + (l - maxL) : 0) + Math.abs(c - cur) + (c === 0 ? 0 : 1);
          if (cost < best) { best = cost; dx = c; }
        }
        L = this.stackLift(i, it.cx + dx);
      }
      // Never push a label above the top limit.
      L = Math.min(L, maxL);
      const eased = it.fresh ? L : r.lift + (L - r.lift) * ease;
      // L is the least lift that clears the labels below: easing up toward it would overlap them.
      r.lift = L > eased ? Math.max(eased, L - OVERLAP_ALLOW) : eased;
      if (it.slide) {
        const s = r.shift ?? 0;
        r.shift = it.fresh ? dx : s + (dx - s) * Math.min(1, dt * 14);
      }
      // Labels above stack on where this one actually is this frame (it may still be gliding).
      it.target = r.lift;
      it.dx = it.slide ? r.shift! : 0;
      it.ref = null;
    }
  }
}
